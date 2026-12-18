import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { candidates, buildRequest, eligible, recent, predict } from '../prediction.js'
import { apply, endpoint } from '../index.js'

const say = (role, text) => ({ role, content: [{ type: 'text', text }] })
const history = [say('user', '检查一下这个版本'), say('assistant', '测试通过了。')]
function fixture(opts = {}) {
  const calls = [], disposers = []
  const route = { provider: 'example', model: 'active', reasoningEffort: 'high' }
  const session = { seq: 1, requestHeader: () => ({ config: route }), deriveMessages: () => history }
  const sessions = new Map([['current', session]])
  let handler
  const ctx = {
    sessions,
    sessionProjections: { getProjections: s => ({ values: { modelSelection: { next: s.selection ?? null } } }) },
    effect(fn) { disposers.push(fn()) },
    connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }) },
    webServer: { register(entry) { assert.equal(entry.path, endpoint); handler = entry.handler; return () => {} } },
    llm: { async prepareCall(config, signal, configure) {
      const controlled = configure(config, { reasoning: { efforts: (opts.efforts ?? ['high', 'off']).map(id => ({ id })) } })
      return { config: { ...controlled, ...opts.override }, async *stream(options) {
        calls.push(options)
        if (opts.stream) return yield* opts.stream(options)
        yield { type: 'text-delta', text: '可以' }
        yield { type: 'text-delta', text: '发布吗？' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    } },
  }
  apply(ctx)
  async function request(patch = {}, options = {}) {
    const payload = JSON.stringify({ sessionId: 'current', mode: 'next', draft: '', limit: 50, ...patch })
    const req = Object.assign(Readable.from([Buffer.from(payload)]), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-ghost-text': '1' }, ...options,
    })
    const res = Object.assign(new EventEmitter(), {
      frames: [],
      writeHead(code, headers) {
        assert.equal(this.code, undefined)
        this.code = code
        this.type = headers['Content-Type'].split(';')[0]
        assert.equal(headers['Cache-Control'], 'no-store')
      },
      write(body) {
        assert.ok(body.endsWith('\n'))
        this.frames.push(JSON.parse(body).preview)
      },
      end(body) { this.result = JSON.parse(body); this.writableEnded = true; this.emit('close') },
    })
    await handler(req, res)
    return { code: res.code, frames: res.frames, type: res.type, ...res.result }
  }
  return { ctx, session, route, calls, request, dispose: () => disposers.forEach(fn => fn()) }
}

test('context includes at most four visible messages, without tools or reasoning', () => {
  const turns = [say('user', 'old'), say('assistant', '测试长文本'.repeat(180)), say('user', '2'), ...history, say('tool', 'tool-result')]
  turns[1].content.push({ type: 'reasoning', text: 'hidden' }, { type: 'tool-call', arguments: 'internal' })
  turns.push({ ...say('user', 'runtime-details'), source: { form: 'snapshot' } })
  const clipped = recent({ deriveMessages: () => turns })
  assert.equal(clipped.length, 4)
  assert.equal(clipped[0].text.length, 420)
  const data = buildRequest(clipped, '帮我')
  assert.doesNotMatch(JSON.stringify(data), /hidden|internal|tool-result|old|runtime-details/)
  assert.equal(JSON.parse(data.messages[0].content[0].text).draft, '帮我')
})
test('filters commands, references, huge drafts and common secrets', () => {
  for (const d of ['/test', '请问 @abc', 'abc '.repeat(400), '只', '密码：dummy', 'a'.repeat(900), 'Authorization: Bearer dummy', 'sk-' + 'q'.repeat(24)]) assert.equal(eligible(d), false)
  assert.equal(eligible('请帮我看一下'), true)
})
test('strips repeated prefixes, numbering, duplicate candidates and previous messages', () => {
  assert.deepEqual(candidates('1. 请帮我检查一下\n检查一下\n2. “写个测试”\n第三条', '请帮我', []), ['检查一下', '写个测试'])
  assert.deepEqual(candidates('NONE\n测试通过了。\n' + '字'.repeat(31), '', recent({ deriveMessages: () => history })), [])
})
test('avoids reasoning, secret-like output and unsafe control characters', () => {
  for (const s of ['<think>hello</think>建议', 'Bearer unsafe', 'hello\u202eworld']) assert.deepEqual(candidates(s, '', []), [])
})
test('isolates thinking controls, keeps the original chat model and allows one usage charge', async () => {
  const { route, calls, request } = fixture()
  const result = await request()
  assert.deepEqual(result.items, ['可以发布吗？'])
  assert.equal(result.used, 1)
  assert.equal(calls[0].provider, route.provider)
  assert.equal(calls[0].model, route.model)
  assert.equal(calls[0].reasoningEffort, 'off')
  assert.equal(calls[0].maxTokens, 96)
  assert.equal(route.reasoningEffort, 'high')
})
test('never downgrades to low or high when there is no explicit off', async () => {
  for (const opts of [{ efforts: ['low', 'high'] }, { override: { reasoningEffort: 'high' } }]) {
    const { request, calls } = fixture(opts)
    assert.equal((await request()).reason, 'no-off')
    assert.equal(calls.length, 0)
  }
})
test('secrets in recent context prevent a prediction before provider dispatch', async () => {
  const { request, calls, session } = fixture()
  session.deriveMessages = () => [say('user', 'api_key=sample-no-real-credential'), ...history]
  assert.equal((await request()).reason, 'private')
  assert.equal(calls.length, 0)
})
test('allows only owner requests, valid POSTs and known sessions', async () => {
  const { request, calls, ctx } = fixture()
  assert.equal((await request({}, { method: 'GET' })).code, 405)
  assert.equal((await request({}, { headers: {} })).code, 415)
  assert.equal((await request({ sessionId: 'unknown' })).code, 404)
  assert.equal((await request({ mode: 'next', draft: '不该发送' })).code, 400)
  for (const limit of [0, -1, 1.5, null, undefined, false, '50', 'custom', 'Infinity', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await request({ limit })).code, 400)
  }
  assert.equal((await request({ draft: 'x'.repeat(9000) })).code, 400)
  ctx.connection.admit = () => ({ rejection: 401 })
  assert.equal((await request()).code, 401)
  ctx.connection.admit = () => ({ peer: { principal: { kind: 'guest' } } })
  assert.equal((await request()).code, 403)
  assert.equal(calls.length, 0)
})
test('does not reuse a suggestion after a new turn or a session change', async () => {
  const { request, calls, session, ctx } = fixture()
  await request()
  assert.equal((await request()).reason, 'cached')
  session.seq++
  assert.equal((await request()).reason, 'ok')
  ctx.sessions.set('next', { ...session })
  assert.equal((await request({ sessionId: 'next' })).reason, 'ok')
  assert.equal(calls.length, 3)
})
test('custom quotas work beyond 500; unlimited continues counting and switching back enforces the total', async () => {
  const { request, calls, session } = fixture()
  for (let i = 1; i <= 501; i++) {
    session.seq++
    const result = await request({ limit: 501 })
    assert.equal(result.reason, 'ok')
    assert.equal(result.used, i)
  }
  session.seq++
  assert.equal((await request({ limit: 501 })).code, 429)
  const resumed = await request({ limit: 'unlimited', stream: true })
  assert.equal(resumed.used, 502)
  assert.equal(resumed.reason, 'ok')
  assert.equal((await request({ limit: 'unlimited' })).charged, false)
  session.seq++
  assert.equal((await request({ limit: 502 })).code, 429)
  assert.equal((await request({ limit: 503 })).used, 503)
  assert.equal(calls.length, 503)
})

test('concurrent preparations cannot overspend the last allowed prediction', async () => {
  const { ctx, request, session, calls } = fixture()
  ctx.sessions.set('another', { ...session })
  const pending = Promise.withResolvers(), bothReady = Promise.withResolvers()
  const prepare = ctx.llm.prepareCall
  let arrived = 0
  ctx.llm.prepareCall = async (...args) => {
    if (++arrived === 2) bothReady.resolve()
    await pending.promise
    return prepare(...args)
  }
  const first = request({ limit: 1 })
  const second = request({ limit: 1, sessionId: 'another' })
  await bothReady.promise
  pending.resolve()
  const results = await Promise.all([first, second])
  assert.deepEqual(results.map(r => r.code).sort(), [200, 429])
  assert.equal(calls.length, 1)
})

test('a cache hit costs nothing; the daily limit blocks another draft', async () => {
  const { request, calls } = fixture()
  await request({ limit: 1 })
  assert.equal((await request({ limit: 1 })).charged, false)
  const limited = await request({ limit: 1, mode: 'draft', draft: '换一句' })
  assert.equal(limited.code, 429)
  assert.equal(calls.length, 1)
})
test('discards stale completions while a response is in flight', async () => {
  const { session, request } = fixture({ async *stream() {
    session.seq++
    yield { type: 'text-delta', text: '过期' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  const result = await request()
  assert.equal(result.reason, 'stale')
  assert.deepEqual(result.items, [])
})
test('an aborted prediction and an unknown model route never leak through fallback', async () => {
  const { ctx, session, calls, request } = fixture()
  await assert.rejects(predict(ctx, session, '取消', AbortSignal.abort(), () => {}), { name: 'AbortError' })
  session.requestHeader = () => null
  ctx.get = () => ({ currentSelection: () => ({ provider: 'other', model: 'other' }) })
  assert.equal((await request()).reason, 'no-model')
  assert.equal(calls.length, 0)
})
test('provider error details are not echoed back to the client', async () => {
  const { request } = fixture({ async *stream() { throw new Error('private diagnostic') } })
  const response = await request()
  assert.equal(response.reason, 'provider')
  assert.doesNotMatch(JSON.stringify(response), /diagnostic/)
})
test('model must finish; no truncated suggestion or leaked reasoning', async () => {
  for (const type of ['reasoning-delta', 'text-delta']) {
    const { request } = fixture({ async *stream() {
      yield { type, text: '片段' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    } })
    assert.deepEqual((await request()).items, [])
  }
})
test('a new draft cancels its predecessor; disposal cancels its successor', async () => {
  const jobs = [Promise.withResolvers(), Promise.withResolvers()]
  let i = 0
  const { request, dispose } = fixture({ async *stream({ signal }) {
    jobs[i++].resolve()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    signal.throwIfAborted()
  } })
  const first = request()
  await jobs[0].promise
  const next = request({ mode: 'draft', draft: '下一句' })
  await jobs[1].promise
  assert.equal((await first).reason, 'stale')
  dispose()
  assert.equal((await next).reason, 'stale')
})

test('a newly selected model takes priority over the last turn, including cache keys', async () => {
  const { session, request, calls } = fixture()
  await request()
  session.selection = { provider: 'next-provider', model: 'new-model' }
  await request()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].provider, 'next-provider')
  assert.equal(calls[1].model, 'new-model')
})
test('a route change during preparation stops the call before any text is sent', async () => {
  const { ctx, session, request, calls } = fixture()
  const prepare = ctx.llm.prepareCall
  ctx.llm.prepareCall = (...args) => {
    session.selection = { provider: 'other', model: 'changed' }
    return prepare(...args)
  }
  assert.equal((await request()).reason, 'stale')
  assert.equal(calls.length, 0)
})

test('streaming is opt-in, shares final cache, and charges once per model call', async () => {
  const { request, calls } = fixture()
  assert.equal((await request({ stream: 'false' })).code, 400)
  const full = await request()
  assert.deepEqual(full.frames, [])
  assert.equal(full.type, 'application/json')
  const data = { mode: 'draft', draft: '这个版本', stream: true }
  const result = await request(data)
  assert.equal(result.type, 'application/x-ndjson')
  assert.deepEqual(result.frames, ['可以', '可以发布吗？'])
  assert.deepEqual(result.items, ['可以发布吗？'])
  assert.equal(result.used, 2)
  for (const stream of [true, false]) {
    const cached = await request({ ...data, stream })
    assert.deepEqual(cached.frames, [])
    assert.deepEqual(cached.items, result.items)
    assert.equal(cached.charged, false)
    assert.equal(cached.used, 2)
  }
  assert.equal(calls.length, 2)
})

test('previews only the first suggestion and returns both full candidates on finish', async () => {
  const { request } = fixture({ async *stream() {
    for (const text of ['请帮', '我', '检查', '一下\n', '请帮我确认一下']) yield { type: 'text-delta', text }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  const result = await request({ mode: 'draft', draft: '请帮我', stream: true })
  assert.deepEqual(result.frames, ['检查', '检查一下'])
  assert.deepEqual(result.items, ['检查一下', '确认一下'])
})

test('partial output never displays split sentinel, reasoning tags or credential patterns', async () => {
  for (const parts of [['N','O','NE'], ['<thi','nk>','not visible','</think>'], ['sk-', 'abcde', 'fghi'], ['无建','议']]) {
    const { request } = fixture({ async *stream() {
      for (const text of parts) yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } })
    const result = await request({ stream: true })
    assert.deepEqual(result.frames, [])
    assert.deepEqual(result.items, [])
  }
})

test('interrupted stream ends with empty result, no diagnostics or partial cache', async () => {
  const { request, calls } = fixture({ async *stream() {
    yield { type: 'text-delta', text: '暂时可见' }
    throw new Error('private diagnostic')
  } })
  const result = await request({ stream: true })
  assert.deepEqual(result.frames, ['暂时可见'])
  assert.deepEqual(result.items, [])
  assert.equal(result.reason, 'provider')
  assert.doesNotMatch(JSON.stringify(result), /diagnostic/)
  await request()
  assert.equal(calls.length, 2)
})

test('a route switch invalidates partial text before another token reaches the UI', async () => {
  const { session, request } = fixture({ async *stream() {
    yield { type: 'text-delta', text: '帮我' }
    session.selection = { provider: 'other', model: 'elsewhere' }
    yield { type: 'text-delta', text: '过期的文字' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  const result = await request({ stream: true })
  assert.deepEqual(result.frames, ['帮我'])
  assert.equal(result.reason, 'stale')
  assert.deepEqual(result.items, [])
})

test('whole-block providers work without deltas and never trigger a retry', async () => {
  const { request, calls } = fixture({ async *stream() {
    yield { type: 'block-end', block: { type: 'text', text: '整句返回' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  const result = await request({ stream: true })
  assert.deepEqual(result.frames, [])
  assert.deepEqual(result.items, ['整句返回'])
  assert.equal(calls.length, 1)
})
