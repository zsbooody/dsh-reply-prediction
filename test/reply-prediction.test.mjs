import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

test('plugin manifest enables client and bundle patch', () => {
  const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(packageJson.name, 'dsh-reply-prediction')
  assert.deepEqual(packageJson.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-locale'])
  assert.match(fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), /reply-prediction/)
})

import { apply } from '../index.js'

function client() {
  let dock, cursor, timer, preview
  const editor = new EventTarget()
  editor.getAttribute = () => null
  const hooks = [], requests = [], writes = []
  const React = {
    useRef: value => hooks[cursor++] ??= { current: value },
    createElement: (type, props, ...children) => typeof type === 'function' ? type(props) : { ...props, children },
    useLayoutEffect(fn, deps) {
      const i = cursor++, old = hooks[i]
      if (old && deps.every((d, j) => d === old.deps[j])) return
      old?.cleanup?.()
      hooks[i] = { deps, fn, cleanup: fn() }
    },
  }
  const slots = {
    inject: (_, register) => register(),
    register(meta, component) {
      if (meta.name === 'conversation.input.placeholder') {
        assert.equal(meta.select({ sessionId: 'other' }), null)
        assert.ok(meta.select({ sessionId: state.sessionId }))
        cursor = 10
        preview = component()
        preview.ref.current = { closest: () => ({ querySelector: () => editor }) }
        hooks[11].cleanup = hooks[11].fn()
        return () => {
          hooks[11]?.cleanup?.()
          hooks.length = 10
          preview = undefined
        }
      }
      assert.equal(meta.name, 'conversation.input.overlay')
      dock = component
    },
  }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    AbortController, window: { __ModuleLoader__: { load: m => m.factory(() => React).apply({ slots }) } },
    setTimeout: fn => timer = fn, clearTimeout: () => { timer = null },
    fetch: (url, opts) => new Promise(resolve => requests.push({
      url: String(url), ...opts, reply: text => resolve(Response.json({ text })),
    })),
  })
  const inputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: state.draftRev }),
    insertText(text, span) {
      if (span.draftRev !== state.draftRev) return false
      writes.push([text, span.draftRev])
      return true
    },
  }
  const state = { sessionId: 'a', openState: 'open', running: false, pendingSubmissions: [],
    draft: '', draftRev: 1, phase: 'plain', attachmentIds: [], occurrences: [], queue: [] }
  return {
    requests, writes,
    preview: () => preview?.children?.[0]?.children?.[0],
    key(key, extra = {}) {
      const e = Object.assign(new Event('keydown', { cancelable: true }), { key, ...extra })
      editor.dispatchEvent(e)
      return e.defaultPrevented
    },
    render(patch = {}) {
      cursor = 0
      Object.assign(state, patch)
      dock({ sessionId: state.sessionId, useSession: f => f(state), useInput: f => f(state), inputActions })
    },
    tick() { const fn = timer; timer = null; return fn?.() },
  }
}

test('restoring or switching idle sessions never predicts, only a new reply enables Tab', async () => {
  const c = client()
  c.render({ openState: 'loading' })
  assert.equal(c.tick(), undefined)
  c.render({ openState: 'open' })
  assert.equal(c.tick(), undefined)
  c.render({ sessionId: 'b' })
  assert.equal(c.tick(), undefined)
  c.render({ running: true })
  c.render({ running: false, awaitingFirstTurn: true })
  assert.equal(c.tick(), undefined)
  c.render({ awaitingFirstTurn: false })
  const first = c.tick()
  assert.equal(c.requests[0].url, 'api/reply-prediction')
  c.requests[0].reply('建议一')
  await first
  assert.equal(c.preview(), '建议一')
  assert.deepEqual(c.writes, [])
  assert.equal(c.key('Tab', { shiftKey: true }), false)
  assert.equal(c.key('Tab', { isComposing: true }), false)
  assert.equal(c.key('Enter'), false)
  assert.equal(c.key('Tab'), true)
  assert.equal(c.preview(), undefined)
  c.render({ draft: '建议一', draftRev: 2 })
  c.render({ draft: '', draftRev: 3 })
  assert.equal(c.tick(), undefined)
  c.render({ running: true })
  c.render({ running: false, phase: 'sending' })
  assert.equal(c.tick(), undefined)
  c.render({ phase: 'plain' })
  const second = c.tick()
  c.requests[1].reply('建议二')
  await second
  assert.equal(c.preview(), '建议二')
  assert.equal(c.key('Escape'), true)
  assert.equal(c.key('Tab'), false)
  assert.deepEqual(c.writes, [['建议一', 1]])
})

test('session switch, typing, attachments and new turns invalidate outstanding predictions', async () => {
  for (const patch of [{ sessionId: 'b' }, { draft: ' ', draftRev: 2 }, { attachmentIds: ['file'] }, { running: true }]) {
    const c = client()
    c.render({ running: true })
    c.render({ running: false })
    const pending = c.tick()
    c.render(patch)
    assert.ok(c.requests[0].signal.aborted)
    c.requests[0].reply('过期')
    await pending
    assert.deepEqual(c.writes, [])
    if (patch.sessionId) {
      assert.equal(c.tick(), undefined)
      c.render({ running: true })
      c.render({ running: false })
      const fresh = c.tick()
      assert.equal(JSON.parse(c.requests[1].body).sessionId, 'b')
      c.requests[1].reply('新会话')
      await fresh
      c.key('Tab')
      assert.deepEqual(c.writes, [['新会话', 1]])
    }
  }
})

test('live and restored logs use the session model without tools and skip incomplete turns', async () => {
  let handler
  const events = [
    { type: 'request/header', data: { header: { config: { model: 'm', provider: 'p' } } } },
    { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] } },
    { type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', content: [
      { type: 'reasoning', text: 'omitted' }, { type: 'text', text: '需要帮助吗？' },
    ] } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  apply({
    effect: fn => fn(), connection: { fetch: { register: r => { handler = r.fetch } } },
    sessions: { get: id => id === 'live' ? { snapshotEvents: () => events } : undefined },
    sessionQuery: { readSession: async () => ({ events }) },
    llm: { prepareCall: async config => ({ config, async *stream(opts) {
      assert.equal(opts.provider, 'p')
      assert.equal(opts.model, 'm')
      assert.equal(opts.tools, undefined)
      assert.doesNotMatch(JSON.stringify(opts.messages), /omitted/)
      yield { type: 'text-delta', text: '需要' }
      yield { type: 'text-delta', text: '。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }) },
  })
  const run = async sessionId => (await handler(new Request('https://example.test/', {
    method: 'POST', body: JSON.stringify({ sessionId }),
  }))).json()
  for (const id of ['live', 'restored']) assert.deepEqual(await run(id), { text: '需要。' })
  events.push({ type: 'turn/start' })
  assert.deepEqual(await run('live'), { text: '' })
})

test('handler validates request input, disabled flag, and output sanitization/limits', async () => {
  const makeHandler = (opts, streamFn) => {
    let handler
    const events = [
      { type: 'request/header', data: { header: { config: { model: 'm', provider: 'p' } } } },
      { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续吗？' }] } },
      { type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '可以继续。' }] } } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    apply({
      effect: fn => fn(),
      connection: { fetch: { register: r => { handler = r.fetch } } },
      sessions: { get: () => ({ snapshotEvents: () => events }) },
      sessionQuery: { readSession: async () => ({ events }) },
      llm: { prepareCall: async config => ({ config, stream: streamFn }) },
    }, opts)
    return (body, raw) => handler(new Request('https://example.test/', {
      method: 'POST', body: raw ?? JSON.stringify(body),
    }))
  }

  let called = false
  const disabled = makeHandler({ enabled: false }, async function* () { called = true })
  const disabledRes = await disabled({ sessionId: 's1' })
  assert.equal(disabledRes.status, 200)
  assert.deepEqual(await disabledRes.json(), { text: '' })
  assert.equal(called, false)

  const badInput = makeHandler({}, async function* () { called = true })
  for (const [body, raw] of [[{}, undefined], [{ sessionId: '' }, undefined], [{ sessionId: 123 }, undefined], [null, '{bad-json']]) {
    const res = await badInput(body, raw)
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), {})
  }
  assert.equal(called, false)

  const sanitize = makeHandler({ maxChars: 12 }, async function* () {
    yield { type: 'text-delta', text: ' 用户：“好的，继续吧” ' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const okRes = await sanitize({ sessionId: 's1' })
  assert.equal(okRes.status, 200)
  assert.deepEqual(await okRes.json(), { text: '好的，继续吧' })

  for (const [text, finish] of [
    ['/help', 'stop'],
    ['```js\nx\n```', 'stop'],
    ['这是一段超过十二个字符限制的回复预测', 'stop'],
    ['被截断', 'length'],
  ]) {
    const reject = makeHandler({ maxChars: 12 }, async function* () {
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: finish } }
    })
    const res = await reject({ sessionId: 's1' })
    assert.equal(res.status, 502)
    assert.deepEqual(await res.json(), { error: 'model' })
  }
})
