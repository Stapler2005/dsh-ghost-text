import { createHash } from 'node:crypto'
import { predict, PredictionError, eligible, selectedRoute } from './prediction.js'

export const name = 'dsh-ghost-text'
export const inject = ['connection', 'connection.authentication', 'llm', 'sessions', 'sessionProjections', 'webServer']
export const endpoint = '/dsh-ghost-text/v1/complete'
const fail = msg => { throw new PredictionError(msg) }

async function readBody(req) {
  if (+req.headers['content-length'] > 8192) fail('invalid')
  const chunks = []
  let n = 0
  for await (const chunk of req) {
    n += chunk.length
    if (n > 8192) fail('invalid')
    chunks.push(chunk)
  }
  let data
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('invalid') }
  if (typeof data?.sessionId !== 'string' || !data.sessionId || data.sessionId.length > 200 ||
      !['next', 'draft'].includes(data.mode) || typeof data.draft !== 'string' ||
      (data.draft !== '') !== (data.mode === 'draft')) fail('invalid')
  if (data.limit !== 'unlimited' && (!Number.isSafeInteger(data.limit) || data.limit < 1)) fail('invalid')
  if (data.stream !== undefined && typeof data.stream !== 'boolean') fail('invalid')
  if (!eligible(data.draft)) fail('private')
  return data
}

export function apply(ctx) {
  const jobs = new Map(), cache = new Map()
  let day = '', count = 0, closed = false
  ctx.effect(() => () => {
    closed = true
    for (const job of jobs.values()) job.abort()
    jobs.clear()
    cache.clear()
  })
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: endpoint, handler }))

  async function handler(req, res) {
    let streaming = false
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    const preview = text => {
      if (res.destroyed || res.writableEnded) return
      if (!streaming) {
        res.writeHead(200, { ...headers, 'Content-Type': 'application/x-ndjson; charset=utf-8' })
        streaming = true
      }
      res.write(JSON.stringify({ preview: text }) + '\n')
    }
    const reply = (status, reason, items = [], charged = false) => {
      if (res.destroyed || res.writableEnded) return
      if (!streaming) res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ reason, items, charged, used: count }) + (streaming ? '\n' : ''))
    }
    let controller, id, charged = false, deadline
    try {
      const auth = ctx.connection.admit(req)
      if (auth?.peer?.principal?.kind !== 'owner') return reply(auth?.rejection === 401 ? 401 : 403, 'denied')
      if (req.method !== 'POST') return reply(405, 'invalid')
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' || req.headers['x-ghost-text'] !== '1') return reply(415, 'invalid')
      const data = await readBody(req)
      if (closed || res.destroyed) return reply(503, 'closed')
      id = data.sessionId
      const session = ctx.sessions.get(id)
      if (!session) return reply(404, 'session')
      const today = new Date().toDateString()
      if (today !== day) { count = 0; day = today; cache.clear() }
      const seq = session.seq
      const selection = selectedRoute(ctx, session) ?? ctx.get?.('agentDefaultModel')?.currentSelection()
      const key = createHash('sha256').update(JSON.stringify([id, seq, selection?.provider, selection?.model, data.draft])).digest('hex')
      const cached = cache.get(key)
      if (cached && cached.until > Date.now()) {
        jobs.get(id)?.abort()
        return reply(200, 'cached', cached.items)
      }
      const limit = data.limit === 'unlimited' ? Infinity : data.limit
      if (count >= limit) return reply(429, 'limit')
      if (jobs.size >= 4 && !jobs.has(id)) return reply(429, 'busy')
      jobs.get(id)?.abort()
      controller = new AbortController()
      jobs.set(id, controller)
      res.once('close', () => controller.abort())
      deadline = AbortSignal.timeout(8500)
      const signal = AbortSignal.any([controller.signal, deadline])
      const checkSession = () => {
        signal.throwIfAborted()
        if (session.seq !== seq || ctx.sessions.get(id) !== session) fail('stale')
        const current = selectedRoute(ctx, session) ?? ctx.get?.('agentDefaultModel')?.currentSelection()
        if (current?.provider !== selection?.provider || current?.model !== selection?.model) fail('stale')
      }
      const items = await predict(ctx, session, data.draft, signal, () => {
        if (count >= limit) fail('limit')
        checkSession()
        charged = true
        count++
      }, data.stream ? text => { checkSession(); preview(text) } : undefined)
      checkSession()
      if (cache.size >= 32) cache.delete(cache.keys().next().value)
      cache.set(key, { items, until: Date.now() + 60_000 })
      reply(200, items.length ? 'ok' : 'empty', items, charged)
    } catch (err) {
      const code = deadline?.aborted ? 'timeout' : controller?.signal.aborted ? 'stale' : err instanceof PredictionError ? err.message : 'provider'
      reply(code === 'invalid' ? 400 : code === 'limit' ? 429 : 200, code, [], charged)
    } finally {
      if (controller && jobs.get(id) === controller) jobs.delete(id)
    }
  }
}
