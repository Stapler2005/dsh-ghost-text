import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const key = 'stapler2005:ghost:v1'
const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

// Mount the real settings and composer callbacks without a running DSH or a paid model.
function composer(t, { mode = 'next', limit = 10, used = 10, stream = false, draft = '' } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new Map([[key, JSON.stringify({ mode, limit, stream, customLimit: 25 })],
    [key + ':meter', JSON.stringify({ day: new Date().toDateString(), n: used })]])
  const calls = [], slots = {}, events = {}, hooks = [], disposers = []
  const eventsTarget = { addEventListener() {}, removeEventListener() {} }
  const doc = { ...eventsTarget, getSelection: () => ({ isCollapsed: true, anchorNode: editor,
    getRangeAt: () => ({ cloneRange: () => ({ setEnd() {}, toString: () => '' }) }) }) }
  const editor = { ownerDocument: doc, textContent: draft, childNodes: [], matches: () => false,
    contains: node => node === editor, getAttribute: k => k === 'contenteditable' ? 'true' : null,
    setAttribute() {}, removeAttribute() {}, hasAttribute: () => true,
    style: { setProperty(k, v) { this.text = JSON.parse(v) }, removeProperty() { this.text = '' } } }
  const card = { ...eventsTarget, querySelector: () => editor, addEventListener(k, fn) { events[k] = fn } }
  const input = { draft, phase: 'plain' }
  const props = { sessionId: 'example', useInput: fn => fn(input), useSessionStatus: fn => fn(new Map()),
    useProjection: (k, fn) => fn({}), inputActions: { captureInsertion: () => ({ start: draft.length, end: draft.length }) } }
  let cursor, effects, plugin
  const react = {
    createElement(type, props, ...children) {
      if (props?.ref) props.ref.current = { ...eventsTarget, closest: () => card }
      return { type, props, children }
    },
    useRef(value) { return hooks[cursor++] ??= { current: value } },
    useState: initial => [initial, () => {}], useSyncExternalStore: (_, get) => get(),
    useEffect(fn, deps) {
      const i = cursor++
      if (!hooks[i] || deps.some((v, j) => v !== hooks[i][j])) effects.push(fn)
      hooks[i] = deps
    },
  }
  const window = { ...eventsTarget, __ModuleLoader__: { load(m) { plugin = m.factory(() => react) } } }
  runInNewContext(code, { window, document: doc, AbortController, TextDecoderStream, setTimeout, clearTimeout,
    ResizeObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: fn => setTimeout(fn, 1),
    cancelAnimationFrame: clearTimeout, localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) },
    async fetch(_, init) {
      const body = JSON.parse(init.body)
      calls.push(body)
      const data = { reason: 'ok', charged: true, items: ['再试一遍？'] }
      if (!body.stream) return Response.json(data)
      return new Response([JSON.stringify({ preview: '再试' }), JSON.stringify(data), ''].join('\n'),
        { headers: { 'content-type': 'application/x-ndjson' } })
    },
  })
  plugin.apply({ effect() {}, slots: { inject: (_, f) => f(), register: ({ name }, f) => { slots[name] = f } } })
  const render = () => {
    cursor = 0
    effects = []
    slots['conversation.input.right'](props).type(props)
    for (const effect of effects) { const dispose = effect(); if (dispose) disposers.push(dispose) }
  }
  const choose = (label, value) => {
    doc.activeElement = null
    events.focusout()
    const panel = slots['settings.section']({}).type().children[0].type()
    const select = panel.children.find(el => el?.children?.[0] === label).children[1]
    const selectedIndex = select.children.findIndex(el => el.props.value === value)
    assert.notEqual(selectedIndex, -1)
    select.props.onChange({ target: { selectedIndex } })
    render()
  }
  const focus = async () => {
    doc.activeElement = editor
    events.focusin({ target: editor })
    t.mock.timers.tick(1)
    t.mock.timers.tick(610)
    await new Promise(setImmediate)
  }
  render()
  t.after(() => disposers.forEach(fn => fn()))
  return { calls, focus, choose, editor, usage: () => JSON.parse(store.get(key + ':meter')).n,
    dismiss: () => events.keydown({ target: editor, key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} }) }
}

test('a capped empty composer retries exactly once after lifting the limit and refocusing', async t => {
  const ui = composer(t)
  await ui.focus()
  assert.equal(ui.calls.length, 0)
  ui.choose('每日上限', 'unlimited')
  assert.equal(ui.calls.length, 0)
  await ui.focus()
  assert.deepEqual(ui.calls.map(r => [r.mode, r.limit]), [['next', 'unlimited']])
  assert.equal(ui.editor.style.text, '再试一遍？')
  await ui.focus()
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.usage(), 11)
  ui.choose('每日上限', 10)
  await ui.focus()
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.usage(), 11)
})

test('a higher custom limit restores streaming next suggestions and respects Escape', async t => {
  const ui = composer(t, { stream: true })
  await ui.focus()
  ui.choose('每日上限', 'custom')
  ui.choose('输入停顿', 400)
  await ui.focus()
  assert.equal(ui.calls[0]?.limit, 25)
  assert.equal(ui.editor.style.text, '再试一遍？')
  ui.dismiss()
  ui.choose('每日上限', 'unlimited')
  await ui.focus()
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.editor.style.text, '')
})

test('unlimited draft completion resumes beyond the old cap and retains total usage', async t => {
  const ui = composer(t, { mode: 'both', draft: '请帮我', used: 750 })
  await ui.focus()
  assert.equal(ui.calls.length, 0)
  ui.choose('每日上限', 'unlimited')
  await ui.focus()
  assert.deepEqual(ui.calls.map(r => [r.mode, r.draft, r.limit]), [['draft', '请帮我', 'unlimited']])
  assert.equal(ui.usage(), 751)
  ui.choose('每日上限', 500)
  await ui.focus()
  assert.equal(ui.calls.length, 1)
})

test('loading a saved unlimited setting works; pause still disables predictions', async t => {
  const ui = composer(t, { limit: 'unlimited', used: 902, stream: true })
  await ui.focus()
  assert.equal(ui.editor.style.text, '再试一遍？')
  assert.equal(ui.usage(), 903)
  ui.choose('预测范围', 'off')
  ui.choose('每日上限', 25)
  ui.choose('每日上限', 'unlimited')
  await ui.focus()
  assert.equal(ui.calls.length, 1)
})
