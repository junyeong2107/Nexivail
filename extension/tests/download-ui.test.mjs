import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { mountDownloads } from '../src/ui/downloads.mjs'

class Element {
  dataset = {}
  children = []
  callbacks = {}
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  get childElementCount() { return this.children.length }
  addEventListener(name, callback) { this.callbacks[name] = callback }
  click() { return this.callbacks.click() }
}

const fixture = (initialState, operation, readStatus = () => initialState) => {
  const elements = new Map()
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element())
      return elements.get(id)
    },
    createElement: () => new Element()
  }
  const element = id => document.getElementById(id)
  globalThis.chrome = {
    permissions: { request() {}, remove() {}, onRemoved: { addListener(listener) { this.dispatch = listener } },
      onAdded: { addListener(listener) { this.dispatch = listener } } },
    storage: { onChanged: { addListener(listener) { this.dispatch = listener } } }
  }
  const controller = mountDownloads({
    message: (key, value) => value === undefined ? key : key + ':' + value,
    request: async (type, payload) => type === 'getDownloadStatus' ? readStatus() : operation(type, payload)
  })
  return { element, controller }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('Home reuses its summary; Protection and explicit refresh read current settings', async () => {
  let reads = 0
  const state = { enabled: false, permission: 'missing' }
  const { controller, element } = fixture(state, () => assert.fail('Unexpected operation'), () => {
    reads++
    return { ...state }
  })
  controller.showView('home')
  await tick()
  controller.showView('settings')
  controller.showView('home')
  await tick()
  assert.equal(reads, 1)
  state.enabled = true
  state.permission = 'granted'
  controller.showView('protection')
  await tick()
  assert.equal(reads, 2)
  assert.equal(element('download-state').textContent, 'downloadStatus_enabled')
  await controller.refreshStatus()
  assert.equal(reads, 3)
})

test('Rapid navigation shares a read; invalidation discards its result and checks only the latest state', async () => {
  const replies = []
  const { controller, element } = fixture(undefined, () => assert.fail('Unexpected operation'),
    () => new Promise(resolve => replies.push(resolve)))
  controller.showView('home')
  controller.showView('protection')
  controller.showView('home')
  controller.showView('protection')
  assert.equal(replies.length, 1)
  chrome.permissions.onRemoved.dispatch({ permissions: ['downloads'] })
  chrome.storage.onChanged.dispatch({ downloadEnabled: {} }, 'local')
  assert.equal(replies.length, 1)
  replies.shift()({ enabled: true, permission: 'granted' })
  await tick()
  assert.equal(element('download-inspect').disabled, true)
  assert.equal(replies.length, 1)
  replies.shift()({ enabled: false, permission: 'missing' })
  await tick()
  assert.equal(element('download-state').textContent, 'downloadStatus_off')
  controller.showView('activity')
  chrome.permissions.onAdded.dispatch({ permissions: ['downloads'] })
  assert.equal(replies.length, 0)
  controller.showView('home')
  replies.shift()({ enabled: false, permission: 'granted' })
  await tick()
  assert.equal(element('home-downloads').textContent, 'downloadStatus_offGranted')
})

test('Continuous invalidation stops after one retry and can recover explicitly', async () => {
  const replies = []
  const { controller, element } = fixture(undefined, () => assert.fail('Unexpected operation'),
    () => new Promise(resolve => replies.push(resolve)))
  controller.showView('protection')
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(replies.length, 1)
    chrome.storage.onChanged.dispatch({ downloadEnabled: {} }, 'local')
    replies.shift()({ enabled: true, permission: 'granted' })
    await tick()
  }
  assert.equal(replies.length, 0)
  assert.equal(element('download-state').textContent, 'downloadStatus_unknown')
  assert.equal(element('download-inspect').disabled, true)
  const refresh = controller.refreshStatus()
  replies.shift()({ enabled: true, permission: 'missing' })
  await refresh
  assert.equal(element('download-state').textContent, 'downloadStatus_missing')
  chrome.permissions.onAdded.dispatch({ permissions: ['downloads'] })
  replies.shift()({ enabled: true, permission: 'granted' })
  await tick()
  assert.equal(element('download-state').textContent, 'downloadStatus_enabled')
})

test('home reads status only and leaving Protection suppresses late rows', async () => {
  const calls = []
  let settle
  const { controller, element } = fixture({enabled:true,permission:'granted'}, type => {
    calls.push(type)
    return new Promise(resolve => { settle = resolve })
  })
  controller.showView('home')
  await tick()
  assert.deepEqual(calls, [])
  controller.showView('protection')
  await tick()
  const scan = element('download-inspect').click()
  controller.showView('home')
  settle({status:'complete',items:[{kind:'archive',chrome:'safe',level:'low',signals:[]}]})
  await scan
  assert.equal(element('download-items').childElementCount, 0)
  assert.equal(element('download-items').hidden, true)
  assert.deepEqual(calls, ['inspectDownloads'])
})

test('activation requests permission synchronously and delegates disabling and removal to the Worker', async () => {
  const order = []
  const state = {enabled:false,permission:'missing'}
  const { controller, element } = fixture(state, (type, payload) => {
    assert.equal(type, 'setDownloadEnabled')
    order.push(payload.value)
    Object.assign(state, { enabled: payload.value })
    if (!payload.value) state.permission = 'missing'
    return state
  })
  chrome.permissions.request = ({ permissions }) => {
    assert.deepEqual(permissions, ['downloads'])
    order.push('request')
    state.permission = 'granted'
    return Promise.resolve(true)
  }
  chrome.permissions.remove = () => assert.fail('Popup delegated permission removal to Worker')
  controller.showView('protection')
  await tick()
  const enabling = element('download-enable').click()
  assert.deepEqual(order, ['request'])
  await enabling
  await element('download-disable').click()
  assert.deepEqual(order, ['request', true, false])
  assert.equal(element('download-state').textContent, 'downloadStatus_off')
  assert.equal(element('download-error').hidden, true)
})
test('permission removal invalidates a pending or displayed result', async () => {
  const state = {enabled:true,permission:'granted'}
  let resolveScan
  const { controller, element } = fixture(state, () => new Promise(resolve => { resolveScan = resolve }))
  controller.showView('protection')
  await tick()
  const scan = element('download-inspect').click()
  state.permission = 'missing'
  chrome.permissions.onRemoved.dispatch({permissions:['downloads']})
  resolveScan({status:'complete',items:[{kind:'archive',chrome:'safe',level:'low',signals:[]}]})
  await scan
  await tick()
  assert.equal(element('download-items').childElementCount, 0)
  assert.equal(element('download-inspect').hidden, true)
  assert.equal(element('download-state').textContent, 'downloadStatus_missing')
})

test('result rendering caps rows and uses only fixed codes, including a zero count', async () => {
  const state = {enabled:true,permission:'granted'}
  const row = {kind:'hidden-file-name',chrome:'uncommon',level:'moderate',signals:['httpDownload','hidden-signal']}
  let result = {status:'partial',items:Array.from({length:20}, () => row)}
  const { controller, element } = fixture(state, () => result)
  controller.showView('protection')
  await tick()
  await element('download-inspect').click()
  const rows = element('download-items')
  assert.equal(rows.childElementCount, 10)
  assert.equal(element('download-scan-state').textContent, 'downloadScan_partial:10')
  assert.equal(rows.children[0].children[0].textContent, 'downloadKind_unknown')
  assert.equal(rows.children[0].children[3].childElementCount, 1)
  result = {status:'empty',items:[]}
  await element('download-inspect').click()
  assert.equal(rows.childElementCount, 0)
  assert.equal(element('download-scan-state').textContent, 'downloadScan_empty:0')
})

test('failed permission removal leaves the feature off with an explicit retry affordance', async () => {
  const state = {enabled:true,permission:'granted'}
  let popupRemovalAttempts = 0
  const { controller, element } = fixture(state, (type, payload) => {
    state.enabled = payload.value
    return { ...state, removalFailed: true }
  })
  chrome.permissions.remove = async () => { popupRemovalAttempts++; return false }
  controller.showView('protection')
  await tick()
  await element('download-disable').click()
  assert.equal(element('download-state').textContent, 'downloadStatus_offGranted')
  assert.equal(element('download-error').textContent, 'downloadPermissionRemoveFailed')
  assert.equal(element('download-disable').hidden, false)
  assert.equal(element('download-inspect').hidden, true)
  assert.equal(popupRemovalAttempts, 0)
})
test('denying optional permission keeps the feature off without writing settings or searching', async () => {
  const state = { enabled: false, permission: 'missing' }
  const { controller, element } = fixture(state, () => assert.fail('Unexpected Worker operation'))
  chrome.permissions.request = async () => false
  controller.showView('protection')
  await tick()
  await element('download-enable').click()
  assert.equal(element('download-state').textContent, 'downloadStatus_off')
  assert.equal(element('download-error').textContent, 'downloadPermissionDeclined')
  assert.equal(element('download-inspect').hidden, true)
})

test('download status, Chrome risk and activity labels are translated in both locales', async () => {
  const read = async locale => JSON.parse(await readFile(
    new URL(`../src/_locales/${locale}/messages.json`, import.meta.url), 'utf8'))
  const [en, ko] = await Promise.all([read('en'), read('ko')])
  const keys = locale => Object.keys(locale).filter(key =>
    key.startsWith('download') || key === 'activityType_download').sort()
  assert.deepEqual(keys(en), keys(ko))
  for (const key of ['downloadScan_empty', 'downloadChrome_content', 'downloadLevel_low',
    'downloadSignal_doubleExtension', 'downloadPermissionRemoveFailed', 'activityType_download',
    'downloadKind_model', 'downloadKind_serialized', 'downloadKind_checkpoint',
    'downloadSignal_deserialization', 'downloadModelScope', 'downloadSerializedScope']) {
    assert.ok(en[key]?.message && ko[key]?.message, key)
  }
})

test('mixed model results show each scope once and keep per-file risk reasons', async () => {
  const modelResult = { kind: 'model', chrome: 'safe', level: 'low', signals: [], filename: 'private-name.gguf' }
  const checkpointResult = { kind: 'checkpoint', chrome: 'content', level: 'moderate', signals: ['deserialization'] }
  const { controller, element } = fixture({ enabled: true, permission: 'granted' }, () => ({
    status: 'complete', items: [modelResult, checkpointResult, modelResult, checkpointResult]
  }))
  controller.showView('protection')
  await tick()
  await element('download-inspect').click()
  const [model, checkpoint] = element('download-items').children
  assert.equal(model.children[0].textContent, 'downloadKind_model')
  assert.equal(model.childElementCount, 3)
  assert.equal(element('download-model-scope').textContent, 'downloadModelScope')
  assert.equal(element('download-serialized-scope').textContent, 'downloadSerializedScope')
  assert.equal(element('download-model-scope').hidden, false)
  assert.equal(element('download-serialized-scope').hidden, false)
  assert.equal(checkpoint.children[0].textContent, 'downloadKind_checkpoint')
  assert.equal(checkpoint.children[1].textContent, 'downloadChrome_content')
  assert.equal(checkpoint.children[3].children[0].textContent, 'downloadSignal_deserialization')
  assert.doesNotMatch(JSON.stringify(model), /private-name/)
  controller.showView('home')
  assert.equal(element('download-model-scope').hidden, true)
  assert.equal(element('download-serialized-scope').hidden, true)
})
