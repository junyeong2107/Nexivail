import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { analyzePrivacy } from '../src/core/privacy-analyzer.mjs'
import { createPrivacyInspection } from '../src/background/privacy-inspection.mjs'
import { createActivityRecorder, privacyOutcome } from '../src/background/activity-manager.mjs'
import { collectPrivacy } from '../src/content/privacy-inspector.mjs'

const page = { scheme: 'https', hostname: 'shop.example.com' }
const route = { scheme: 'https', hostname: page.hostname, sameOrigin: true, method: 'post',
  sensitive: true, password: true, userInfo: false }
const metadata = { forms: 1, sensitive: true, routes: [route], limits: [], areas: [] }

test('privacy evidence distinguishes transport, origin, identity boundaries and GET', () => {
  assert.deepEqual(analyzePrivacy(page, metadata).signals, [])
  const risk = analyzePrivacy(page, { ...metadata, routes: [
    { ...route, hostname: 'auth.example.com', sameOrigin: false },
    { ...route, scheme: 'http', hostname: 'payment.example.org', sameOrigin: false, method: 'get' },
    { ...route, scheme: 'http', hostname: 'payment.example.org', sameOrigin: false, method: 'get' }
  ] })
  assert.deepEqual(new Set(risk.signals), new Set(['httpDestination', 'otherOrigin', 'externalDomain', 'sensitiveGet']))
  assert.equal(risk.signals.length, 4)
  assert.deepEqual(analyzePrivacy({ ...page, scheme: 'http' }, {
    ...metadata, routes: [{ ...route, sameOrigin: false }]
  }).signals, ['httpInput', 'otherOrigin'])
  assert.deepEqual(analyzePrivacy({ scheme: 'http', hostname: '[::1]' }, {
    ...metadata, routes: [{ ...route, hostname: '[::1]', scheme: 'http' }]
  }).signals, ['localHttpInput'])
})

test('analyzer handles PRIVATE suffixes, unknown boundaries, ordinary search and malformed results', () => {
  const target = { ...route, hostname: 'other.github.io', sameOrigin: false, sensitive: false, password: false, method: 'get' }
  assert.deepEqual(analyzePrivacy({ ...page, hostname: 'tenant.github.io' }, { ...metadata, routes: [target] }).signals, ['externalDomain'])
  const unknown = analyzePrivacy({ ...page, hostname: 'shop.test' }, { ...metadata, routes: [{ ...target, hostname: 'id.test' }] })
  assert.equal(unknown.status, 'partial')
  assert.ok(unknown.limits.includes('unknownBoundary'))
  assert.deepEqual(analyzePrivacy(page, { ...metadata, routes: [{ ...route, sensitive: false, password: false, method: 'get' }] }).signals, [])
  assert.equal(analyzePrivacy(page, { ...metadata, routes: [{ ...route, hostname: 'example.com/?secret=x' }] }).status, 'failed')
  assert.equal(analyzePrivacy(page, { ...metadata, routes: [], token: 'synthetic-secret' }).status, 'failed')
})

test('HTTP local input signals require a loopback IP or localhost name', () => {
  const cases = {
    '127.0.0.1': 'localHttpInput', '127.255.1.2': 'localHttpInput',
    '127.example.com': 'httpInput', '127.example.test': 'httpInput',
    '128.0.0.1': 'httpInput', '192.168.1.10': 'httpInput', '10.1.2.3': 'httpInput',
    localhost: 'localHttpInput', 'app.localhost': 'localHttpInput',
    '[::1]': 'localHttpInput', '[::ffff:7f00:1]': 'localHttpInput', '[::ffff:a00:1]': 'httpInput'
  }
  for (const [hostname, expected] of Object.entries(cases)) {
    assert.deepEqual(analyzePrivacy({ scheme: 'http', hostname }, {
      ...metadata, routes: [{ ...route, scheme: 'http', hostname }]
    }).signals, [expected], hostname)
  }
})

test('worker selects the active tab itself and drops results after document change, tab change or permission failure', async () => {
  let active = { id: 9, windowId: 1, url: 'https://shop.example.com/?synthetic-secret' }
  const tabs = { query: async () => active ? [active] : [] }
  let documentId = 'one'
  let first = true
  const scripting = { async executeScript(spec) {
    assert.deepEqual(spec.target, { tabId: 9, frameIds: [0] })
    assert.equal(spec.world, 'ISOLATED')
    assert.equal(JSON.stringify(spec).includes('synthetic-secret'), false)
    if (first) { first = false; return [{ frameId: 0, documentId: 'one', result: metadata }] }
    first = true
    return [{ frameId: 0, documentId, result: true }]
  } }
  const inspect = createPrivacyInspection(tabs, scripting)
  assert.equal((await inspect({ tabId: 999 })).status, 'complete')
  documentId = 'two'
  assert.equal((await inspect()).status, 'changed')
  active = null
  assert.equal((await inspect()).status, 'unavailable')
  active = { id: 9, url: 'chrome://settings/' }
  assert.equal((await inspect()).status, 'unsupported')
  active = { id: 9, url: 'https://shop.example.com/' }
  scripting.executeScript = async () => { throw Error('synthetic-secret') }
  assert.deepEqual(await inspect(), { status: 'denied' })
})

function node(localName, attributes = {}, props = {}) {
  return { localName, namespaceURI: 'http://www.w3.org/1999/xhtml', shadowRoot: null,
    getAttribute: key => attributes[key] ?? null, ...props,
    get value() { throw Error('synthetic-secret: value accessed') }
  }
}

function withDocument(t, elements, baseURI = 'https://form.example.org/path/?synthetic-secret') {
  const saved = Object.getOwnPropertyDescriptors(globalThis)
  t.after(() => { for (const key of ['document', 'location', 'Element']) {
    if (saved[key]) Object.defineProperty(globalThis, key, saved[key])
    else delete globalThis[key]
  } })
  globalThis.Element = class {
    getAttribute(key) { return this.getAttribute(key) }
    hasAttribute(key) { return this.getAttribute(key) !== null }
    matches(selector) {
      assert.equal(selector, ':disabled')
      return this.disabled || this.disabledByFieldset || false
    }
  }
  globalThis.location = new URL('https://shop.example.com/?synthetic-secret')
  globalThis.document = { baseURI, createTreeWalker: () => {
    let offset = 0
    return { nextNode: () => elements[offset++] ?? null }
  }, get cookie() { throw Error('synthetic-secret: cookie accessed') } }
}

test('collector handles base, default action and associated controls without reading synthetic secrets', t => {
  const form = node('form', { action: 'submit', method: 'post' })
  const self = node('form', { action: '' })
  withDocument(t, [form, self, node('input', { name: 'password' }, { form, type: 'password' }),
    node('button', { formaction: 'http://sink.example.net/?synthetic-secret', formmethod: 'get' }, { form, type: 'submit' }),
    node('iframe')])
  const result = collectPrivacy()
  assert.equal(result.forms, 2)
  assert.deepEqual(result.areas, ['frames'])
  assert.ok(result.routes.some(item => item.hostname === 'form.example.org' && item.password && item.method === 'post'))
  assert.ok(result.routes.some(item => item.hostname === 'sink.example.net' && item.method === 'get'))
  assert.ok(result.routes.some(item => item.hostname === 'shop.example.com' && item.method === 'get'))
  assert.doesNotMatch(JSON.stringify(result), /synthetic-secret/)
})

test('unsupported schemes, dialog, malformed actions and unvisited elements remain partial', t => {
  const form = node('form', { action: 'https://demo:synthetic-secret@예시.kr:8443/collect', method: 'invalid' })
  const span = node('span')
  withDocument(t, [form, node('input', { name: 'card', autocomplete: 'billing cc-number' }, { form, type: 'text' }),
    node('form', { action: 'mailto:fixture@example.test' }), node('form', { action: 'javascript:void(0)' }),
    node('form', { action: 'data:text/plain,example' }), node('form', { method: 'dialog' }),
    node('form', { action: 'https://[not-an-address]/' }), node('form', { action: 'a'.repeat(4097) }),
    ...Array(10_010).fill(span)])
  const result = collectPrivacy()
  assert.deepEqual(new Set(result.limits), new Set(['domLimit', 'unsupportedTarget', 'dialog', 'invalidTarget', 'attributeLimit']))
  assert.equal(result.routes.length, 1)
  assert.equal(result.routes[0].hostname, 'xn--vv4b11d.kr')
  assert.equal(result.routes[0].method, 'get')
  assert.equal(result.routes[0].userInfo, true)
  assert.doesNotMatch(JSON.stringify(result), /synthetic-secret|collect|mailto/)
  assert.equal(analyzePrivacy(page, result).status, 'partial')
})

test('controls disabled by a fieldset do not add sensitive GET or submit override signals', t => {
  const form = node('form', { action: '', method: 'get' })
  withDocument(t, [form, node('input', {}, { form, type: 'search' }),
    node('input', { name: 'disabledPassword' }, { form, type: 'password', disabledByFieldset: true }),
    node('button', { formaction: 'http://outside.example.net/' }, { form, type: 'submit', disabledByFieldset: true })])
  const result = collectPrivacy()
  assert.equal(result.sensitive, false)
  assert.equal(result.routes.length, 1)
  assert.deepEqual(analyzePrivacy(page, result).signals, [])
})

test('unnamed active sensitive fields affect HTTP input but are omitted from native GET data', t => {
  const form = node('form', { action: '', method: 'get' })
  const named = node('form', { action: '', method: 'post' })
  withDocument(t, [form, named,
    node('input', {}, { form, type: 'password' }),
    node('input', { name: '' }, { form, type: 'email' }),
    node('input', { name: 'password' }, { form: named, type: 'password' }),
    node('button', { formmethod: 'get' }, { form: named, type: 'submit' })])
  globalThis.location = new URL('http://shop.example.com/')
  const result = collectPrivacy()
  assert.equal(result.sensitive, true)
  assert.ok(result.routes.some(item => item.method === 'get' && !item.sensitive))
  assert.ok(result.routes.some(item => item.method === 'get' && item.sensitive))
  assert.deepEqual(analyzePrivacy({ ...page, scheme: 'http' }, {
    ...result, routes: result.routes.filter(item => !item.sensitive)
  }).signals, ['httpInput'])
})

test('inspection bounds concurrent requests and removes temporary tab listeners on change or close', async () => {
  const event = () => {
    const listeners = new Set()
    return {
      listeners, emit: (...args) => listeners.forEach(listener => listener(...args)),
      addListener: handler => listeners.add(handler), removeListener: handler => listeners.delete(handler)
    }
  }
  const tabs = { query: async () => [{ id: 1, windowId: 2, url: 'https://shop.example.com/' }],
    onActivated: event(), onUpdated: event(), onRemoved: event() }
  for (const [name, args] of [['onActivated', [{ tabId: 4, windowId: 2 }]], ['onRemoved', [1]],
    ['onUpdated', [1, { status: 'loading' }]]]) {
    const { promise: started, resolve: start } = Promise.withResolvers()
    const { promise, resolve } = Promise.withResolvers()
    const inspect = createPrivacyInspection(tabs, { executeScript: () => { start(); return promise } })
    const inFlight = inspect()
    await started
    assert.equal((await inspect()).status, 'busy')
    tabs[name].emit(...args)
    resolve([{ frameId: 0, documentId: 'one', result: metadata }])
    assert.equal((await inFlight).status, 'changed')
    for (const event of [tabs.onActivated, tabs.onUpdated, tabs.onRemoved]) assert.equal(event.listeners.size, 0)
  }
})

test('privacy starts on the original tab and discards results if the tab changes while recording is delayed', async () => {
  let tabId = 8
  let onActivated
  const targets = []
  const tabs = {
    query: async () => [{ id: tabId, windowId: 1, url: 'https://shop.example.com/' }],
    onActivated: { addListener: fn => { onActivated = fn }, removeListener: () => { onActivated = undefined } }
  }
  const inspect = createPrivacyInspection(tabs, { async executeScript(options) {
    targets.push(options.target.tabId)
    return [{ frameId: 0, documentId: 'initial', result: targets.length === 1 ? metadata : true }]
  } })
  const { promise: admitted, resolve: accept } = Promise.withResolvers()
  const { promise: awaitingDelivery, resolve: delayed } = Promise.withResolvers()
  let saved
  const record = createActivityRecorder({
    begin: () => admitted,
    async append(_, rows) { saved = rows; return true }
  })
  const operation = record((observe, finish) => inspect({
    beforeDelivery: latest => {
      delayed()
      return finish(() => observe(['privacy'], privacyOutcome(latest())))
    }
  }), 'privacy', () => {})
  await awaitingDelivery
  tabId = 9
  onActivated({ tabId, windowId: 1 })
  accept('activity-generation')
  assert.deepEqual(await operation, { status: 'changed' })
  assert.deepEqual(saved, [{ type: 'privacy', outcome: 'unverified' }])
  assert.deepEqual(targets, [8, 8])
  assert.equal(onActivated, undefined)
})

test('every privacy result has Korean and English text, with no persistent content script or host permission', () => {
  const read = path => JSON.parse(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'))
  const en = read('_locales/en/messages.json')
  const ko = read('_locales/ko/messages.json')
  const keys = Object.keys(en).filter(key => key.startsWith('privacy'))
  assert.ok(keys.length >= 30)
  assert.deepEqual(keys.sort(), Object.keys(ko).filter(key => key.startsWith('privacy')).sort())
  for (const key of keys) assert.ok(en[key].message && ko[key].message, key)
  const manifest = read('manifest.json')
  assert.equal(manifest.host_permissions, undefined)
  assert.equal(manifest.content_scripts, undefined)
})

test('a completed scan is recorded once when the tab, window or document changes during append', async () => {
  for (const trigger of ['tab', 'window', 'document']) {
    let active = 8
    let windowId = 1
    let onUpdated
    const tabs = {
      query: async () => [{ id: active, windowId, url: 'https://shop.example.com/' }],
      onUpdated: { addListener: fn => { onUpdated = fn }, removeListener: () => { onUpdated = undefined } }
    }
    let injections = 0
    const inspect = createPrivacyInspection(tabs, { async executeScript() {
      return [{ frameId: 0, documentId: 'initial', result: ++injections === 1 ? metadata : true }]
    } })
    const { promise: reachedAppend, resolve: started } = Promise.withResolvers()
    const { promise: waiting, resolve: complete } = Promise.withResolvers()
    const writes = []
    const record = createActivityRecorder({
      begin: async () => 'activity-generation',
      async append(_, rows) {
        writes.push(rows)
        started()
        return waiting
      }
    })
    const operation = record((observe, finish) => inspect({
      beforeDelivery: latest => finish(() => observe(['privacy'], privacyOutcome(latest())))
    }), 'privacy', () => {})
    await reachedAppend
    assert.deepEqual(await inspect(), { status: 'busy' })
    if (trigger === 'tab') active = 9
    else if (trigger === 'window') windowId = 2
    else onUpdated(8, { status: 'loading' })
    complete(true)
    assert.deepEqual(await operation, { status: 'changed' })
    assert.deepEqual(writes, [[{ type: 'privacy', outcome: 'success' }]])
    assert.equal(injections, trigger === 'document' ? 2 : 3)
    assert.equal(onUpdated, undefined)
  }
})

test('a same-URL document replacement during recording is rejected before the update event arrives', async () => {
  const tabs = { query: async () => [{ id: 8, windowId: 1, url: 'https://shop.example.com/' }] }
  let documentId = 'original'
  let injections = 0
  const inspect = createPrivacyInspection(tabs, { async executeScript({ func }) {
    injections++
    return [{ frameId: 0, documentId, result: func === collectPrivacy ? metadata : true }]
  } })
  const result = await inspect({ beforeDelivery: async () => {
    documentId = 'replacement'
  } })
  assert.deepEqual(result, { status: 'changed' })
  assert.equal(injections, 3)
})
