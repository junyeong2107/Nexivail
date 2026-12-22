import assert from 'node:assert/strict'
import test from 'node:test'

class Element {
  children = []
  classList = { toggle() {} }
  callbacks = new Map()
  dataset = {}
  attributes = new Map()
  open = true
  addEventListener(type, fn) {
    const callbacks = this.callbacks.get(type) ?? []
    this.callbacks.set(type, [...callbacks, fn])
  }
  fire(type) { return Promise.all((this.callbacks.get(type) ?? []).map(fn => fn())) }
  getAttribute(key) { return this.attributes.get(key) }
  setAttribute(key, value) { this.attributes.set(key, value) }
  closest() { return this }
  replaceChildren(...children) { this.children = children }
  append(...children) { this.children.push(...children) }
  get childElementCount() { return this.children.length }
}

async function mountPopup(t, sendMessage) {
  const originalChrome = globalThis.chrome
  const originalDocument = globalThis.document
  t.after(() => { globalThis.chrome = originalChrome; globalThis.document = originalDocument })
  const elements = new Map()
  const elem = id => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  const buttons = ['home', 'protection', 'activity', 'settings'].map(view => {
    const button = elem('button-' + view)
    button.dataset.viewButton = view
    button.setAttribute('aria-controls', 'view-' + view)
    return button
  })
  const storageHandlers = []
  globalThis.document = {
    documentElement: { dataset: {} },
    querySelector: selector => elem(selector.replace(/^#/, '')),
    querySelectorAll: selector => selector === '[data-view-button]' ? buttons : [],
    getElementById: elem,
    createElement: () => new Element()
  }
  globalThis.chrome = {
    i18n: { getMessage: key => key === '@@ui_locale' ? 'en' : key },
    runtime: { getManifest: () => ({ version: '0.0.0' }), async sendMessage(message) {
      return { ok: true, data: await sendMessage(message.type) }
    } },
    permissions: { onRemoved: { addListener() {} }, onAdded: { addListener() {} } },
    storage: { local: { async get() { return {} } }, onChanged: {
      addListener: handler => storageHandlers.push(handler)
    } }
  }
  await import(`../src/popup/popup.mjs?${encodeURIComponent(t.name)}`)
  return { elem, storageChanged: changes => storageHandlers.forEach(handler => handler(changes, 'local')) }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
const ready = { protection: { state: 'disabled', ruleCount: null }, filtering: { state: 'ready' } }
const activity = entries => ({ enabled: true, count: entries.length, entries })

test('legacy scan records describe analysis rather than final result delivery', async t => {
  const { elem } = await mountPopup(t, type => type === 'getActivity' ? activity([
    { timestamp: 60_000, type: 'download', outcome: 'success' },
    { timestamp: 60_000, type: 'privacy', outcome: 'partial' },
    { timestamp: 60_000, type: 'domainOn', outcome: 'success' }
  ]) : ready)
  await elem('button-activity').fire('click')
  await tick()
  assert.deepEqual(elem('activity-list').children.map(item => item.textContent.split(' · ').at(-1)), [
    'activityScan_success', 'activityScan_partial', 'activityOutcome_success'
  ])
})

test('URL reinspection clears a previous host and suppresses competing requests while busy', async t => {
  const inspect = []
  let writes = 0
  const { elem } = await mountPopup(t, type => {
    if (type === 'inspect') return new Promise(resolve => inspect.push(resolve))
    if (type === 'setHostSignals' || type === 'setProtectionEnabled') writes++
    return ready
  })
  inspect[0]({ ...ready, showHostSignals: true,
    result: { status: 'ok', hostname: 'previous.example.test', scheme: 'https', signals: [] },
    risk: { completed: true, evidence: [], notChecked: [] } })
  await tick()
  assert.equal(elem('hostname').textContent, 'previous.example.test')
  const refresh = elem('refresh').fire('click')
  await Promise.all([elem('refresh').fire('click'), elem('host-signals').fire('change'), elem('protection-enabled').fire('change')])
  assert.equal(inspect.length, 2)
  assert.equal(writes, 0)
  inspect[1]({ ...ready, showHostSignals: true, result: { status: 'changed' }, risk: { completed: false } })
  await refresh
  assert.equal(elem('hostname').textContent, '')
  assert.equal(elem('status').textContent, 'inspectionChanged')
})

test('privacy findings are discarded when leaving Protection and older requests cannot unlock a new check', async t => {
  const pending = []
  const { elem } = await mountPopup(t, type => {
    if (type === 'inspectPrivacy') return new Promise(resolve => pending.push(resolve))
    return ready
  })
  await elem('button-protection').fire('click')
  const first = elem('privacy-inspect').fire('click')
  await elem('button-home').fire('click')
  await elem('button-protection').fire('click')
  assert.equal(elem('privacy-state').textContent, 'privacy_idle')
  assert.equal(elem('privacy-inspect').disabled, false)
  const second = elem('privacy-inspect').fire('click')
  pending[0]({ status: 'complete', signals: ['thirdPartyForm'] })
  await first
  assert.equal(elem('privacy-findings').childElementCount, 0)
  assert.equal(elem('privacy-inspect').disabled, true)
  pending[1]({ status: 'complete', signals: [] })
  await second
  assert.equal(elem('privacy-state').textContent, 'privacy_clear')
})

test('an external activity clear discards stale history and refreshes only while Activity is visible', async t => {
  const pending = []
  const { elem, storageChanged } = await mountPopup(t, type => {
    if (type === 'getActivity') return new Promise(resolve => pending.push(resolve))
    return ready
  })
  await elem('button-activity').fire('click')
  storageChanged({ protectionActivity: {} })
  pending[0](activity([{ timestamp: 60_000, type: 'privacy', outcome: 'success' }]))
  await tick()
  assert.equal(elem('activity-list').childElementCount, 0)
  assert.equal(pending.length, 2)
  pending[1](activity([]))
  await tick()
  await elem('button-home').fire('click')
  storageChanged({ protectionActivity: {} })
  assert.equal(pending.length, 2)
  await elem('button-activity').fire('click')
  assert.equal(pending.length, 3)
  pending[2](activity([]))
})

test('a repair during activity read preserves its repaired-data feedback', async t => {
  let finishRead
  let reads = 0
  const { elem, storageChanged } = await mountPopup(t, type => {
    if (type !== 'getActivity') return ready
    reads++
    return new Promise(resolve => { finishRead = resolve })
  })
  await elem('button-activity').fire('click')
  const state = { generation: 'one', enabled: true }
  storageChanged({ protectionActivity: {
    oldValue: { ...state, entries: [{}] },
    newValue: { ...state, entries: [] }
  } })
  finishRead({ ...activity([]), damaged: true })
  await tick()
  assert.equal(reads, 1)
  assert.match(elem('activity-status').textContent, /activityDamaged/)
})
