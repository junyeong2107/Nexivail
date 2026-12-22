import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeUrl } from '../src/core/url-analyzer.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'
import { inspectActiveTab } from '../src/background/inspection.mjs'

test('HTTPS addresses expose the hostname only', () => {
  assert.deepEqual(analyzeUrl('https://docs.example.test:8443/signin?demo=sample#anchor'), {
    status: 'ok', hostname: 'docs.example.test', scheme: 'https', signals: []
  })
})

test('HTTP and presence of URL user info yield independent signals without values', () => {
  assert.deepEqual(analyzeUrl('http://demo:placeholder@shop.example.test/'), {
    status: 'ok', hostname: 'shop.example.test', scheme: 'http', signals: ['http', 'userInfo']
  })
})

test('IPv4, IPv6 and IDNs produce host signals, including normalized forms', () => {
  assert.deepEqual(analyzeUrl('https://127.0.0.1/').signals, ['ipHost'])
  assert.deepEqual(analyzeUrl('https://[::1]/').signals, ['ipHost'])
  assert.deepEqual(analyzeUrl('https://한글.example.test/').signals, ['punycodeHost'])
  assert.deepEqual(analyzeUrl('https://203.0.113.1/').signals, ['ipHost'])
})

test('host setting does not hide HTTP or URL user info findings', () => {
  assert.deepEqual(analyzeUrl('http://demo@127.0.0.1/', false).signals, ['http', 'userInfo'])
})

test('missing, invalid and unsupported addresses produce distinct statuses', () => {
  for (const input of [undefined, null, '', ' ']) assert.deepEqual(analyzeUrl(input), { status: 'unavailable' })
  assert.deepEqual(analyzeUrl('https://'), { status: 'invalid' })
  for (const input of ['chrome://settings', 'file:///example.txt', 'blob:https://example.test/id']) {
    assert.deepEqual(analyzeUrl(input), { status: 'unsupported' })
  }
})

test('local settings survive new store instances and reject invalid writes', async () => {
  const data = {}
  const area = {
    async get(key) { return { [key]: data[key] } },
    async set(values) { Object.assign(data, values) }
  }
  const settings = createSettingsStore(area)
  assert.equal(await settings.getHostSignals(), true)
  await settings.setHostSignals(false)
  assert.equal(await createSettingsStore(area).getHostSignals(), false)
  await assert.rejects(settings.setHostSignals('false'), TypeError)
  assert.equal(await settings.getHostSignals(), false)
  data.showHostSignals = 123
  assert.equal(await settings.getHostSignals(), true)
})

test('inspection queries the active tab and applies local settings', async () => {
  const tabs = {
    async query(options) {
      assert.deepEqual(options, { active: true, lastFocusedWindow: true })
      return [{ url: 'http://127.0.0.1/' }]
    }
  }
  const domainLists = { blockedDomains: [], exceptionDomains: [] }
  const settings = {
    async getSettings() { return { showHostSignals: false, domainLists } }
  }
  assert.deepEqual(await inspectActiveTab(tabs, settings), {
    result: { status: 'ok', hostname: '127.0.0.1', scheme: 'http', signals: ['http'] },
    risk: {
      status: 'ok', completed: true, hostname: '127.0.0.1', registrableDomain: null,
      score: 0, level: 'none', evidence: [], listMatch: null, knownListStatus: 'notConfigured',
      notChecked: ['pageContent', 'knownRiskDomains']
    },
    showHostSignals: false,
    domainLists
  })
  assert.equal((await inspectActiveTab({ async query() { return [] } }, settings)).result.status, 'unavailable')
  assert.equal((await inspectActiveTab({ async query() { return [{}] } }, settings)).result.status, 'unavailable')
})

test('browser API failures reach the worker without embedding input in the result', async () => {
  const error = new Error('API unavailable')
  await assert.rejects(inspectActiveTab({ async query() { throw error } }, {
    async getSettings() { return { showHostSignals: true, domainLists: { blockedDomains: [], exceptionDomains: [] } } }
  }), error)
  const store = createSettingsStore({
    async get() { throw error },
    async set() { throw error }
  })
  await assert.rejects(store.getHostSignals(), error)
  await assert.rejects(store.setHostSignals(true), error)
})

test('withholds the captured host if the active page changes while settings are loading', async () => {
  let activeUrl = 'https://first.example.test/'
  let finishSettings
  const pendingSettings = new Promise(resolve => { finishSettings = resolve })
  const inspection = inspectActiveTab({
    async query() { return [{ url: activeUrl }] }
  }, {
    getSettings: async () => ({
      showHostSignals: await pendingSettings,
      domainLists: { blockedDomains: [], exceptionDomains: [] }
    })
  })
  activeUrl = 'https://second.example.test/'
  finishSettings(true)
  const { result, risk } = await inspection
  assert.deepEqual(result, { status: 'changed' })
  assert.equal(risk.completed, false)
  assert.equal(risk.hostname, undefined)
})

test('revalidates the tab and visible URL after asynchronous protection checks', async () => {
  const initial = { id: 3, windowId: 4, url: 'https://first.example.test/' }
  for (const current of [undefined, { ...initial, id: 9 }, { ...initial, windowId: 5 },
    { ...initial, url: undefined }, { ...initial, pendingUrl: 'https://next.example.test/' }]) {
    let tab = initial
    const { result } = await inspectActiveTab({ async query() { return tab ? [tab] : [] } }, {
      async getSettings() { return { showHostSignals: true, domainLists: {} } }
    }, { async resolveProtection() { tab = current } })
    assert.deepEqual(result, { status: 'changed' })
  }
})

test('same-URL reload invalidates the result and the temporary listener is removed', async () => {
  let listener
  const tab = { id: 3, windowId: 4, url: 'https://first.example.test/' }
  const { result } = await inspectActiveTab({ async query() { return [tab] }, onUpdated: {
    addListener(value) { listener = value },
    removeListener(value) { assert.equal(listener, value); listener = undefined }
  } }, { async getSettings() { return { showHostSignals: true, domainLists: {} } } }, {
    async resolveFiltering() { listener(tab.id, { status: 'loading' }) }
  })
  assert.deepEqual(result, { status: 'changed' })
  assert.equal(listener, undefined)
})

test('navigation to a different pending URL withholds the previous page result', async () => {
  const { result, risk } = await inspectActiveTab({
    async query() {
      return [{ url: 'https://previous.example.test/', pendingUrl: 'https://next.example.test/' }]
    }
  }, {
    async getSettings() { return { showHostSignals: true, domainLists: { blockedDomains: [], exceptionDomains: [] } } }
  })
  assert.deepEqual(result, { status: 'unavailable' })
  assert.deepEqual(risk, {
    status: 'unavailable', completed: false, score: null, level: 'unavailable',
    evidence: [], listMatch: null, knownListStatus: 'notChecked', registrableDomain: null,
    notChecked: ['urlSignals', 'domainBoundary', 'userLists', 'knownRiskDomains', 'pageContent']
  })
})

test('missing stored lists reach the inspection result without dropping valid exact matches', async () => {
  const store = createSettingsStore({
    async get() { return { domainLists: { blockedDomains: ['blocked.example.test'] } } }
  })
  const checked = await inspectActiveTab({ async query() { return [{ url: 'https://blocked.example.test/' }] } }, store)
  assert.deepEqual(checked.risk.listMatch, { type: 'userBlocked', hostname: 'blocked.example.test' })
  assert.ok(checked.risk.notChecked.includes('userLists'))
  const issues = [{ list: 'exceptionDomains', status: 'missing' }]
  assert.deepEqual(checked.domainLists.userListIssues, issues)
  const unavailable = await inspectActiveTab({ async query() { return [] } }, store)
  assert.equal(unavailable.result.status, 'unavailable')
  assert.deepEqual(unavailable.domainLists.userListIssues, issues)
  const refreshed = await inspectActiveTab({ async query() { return [{ url: 'https://blocked.example.test/' }] } },
    store, { includeDomainLists: false })
  assert.deepEqual(refreshed, {
    ...checked, domainLists: { userListsPartial: true, userListIssues: issues }
  })
})

test('worker only accepts expected popup messages and keeps browser errors private', async t => {
  const id = 'nexivail-test'
  const url = `chrome-extension://${id}/popup/index.html`
  let listener
  let storageListener
  let installedListener
  let startupListener
  let ruleReads = 0
  let writes = 0
  let downloadSearches = 0
  const blockedDomains = ['blocked.example.test']
  const chromeMock = {
    runtime: {
      id,
      getURL: path => `chrome-extension://${id}/${path}`,
      onInstalled: { addListener(callback) { installedListener = callback } },
      onStartup: { addListener(callback) { startupListener = callback } },
      onMessage: { addListener(callback) { listener = callback } }
    },
    declarativeNetRequest: {
      async getEnabledRulesets() { return [] },
      async getDynamicRules(filter) { if (!filter) ruleReads++; return [] }
    },
    storage: {
      local: {
        async get() {
          return {
            protectionAwaitingLists: false,
            domainLists: { blockedDomains: [...blockedDomains], exceptionDomains: [] }
          }
        },
        async set() { writes++; throw new Error('private browser error') }
      },
      onChanged: { addListener(callback) { storageListener = callback } }
    },
    tabs: { async query() { return [{ url: 'https://example.test/' }] } },
    permissions: { async contains() { return true } },
    downloads: { async search() { downloadSearches++; return [] } }
  }
  t.mock.method(chromeMock.runtime.onMessage, 'addListener')
  const previous = globalThis.chrome
  globalThis.chrome = chromeMock
  t.after(() => {
    if (previous === undefined) delete globalThis.chrome
    else globalThis.chrome = previous
  })
  await import('../src/background/worker.mjs')
  assert.equal(chromeMock.runtime.onMessage.addListener.mock.callCount(), 1)
  const unexpectedResponse = t.mock.fn()
  for (const sender of [{ id: 'other', url }, { id, url: `${url}?different` }]) {
    assert.equal(listener({ type: 'inspectPrivacy', tabId: 999 }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'setHostSignals', value: true }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'setProtectionEnabled', value: true }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'refreshProtection' }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'getFilteringStatus' }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'setFilteringSettings', value: {} }, sender, unexpectedResponse), undefined)
    assert.equal(listener({ type: 'refreshFiltering' }, sender, unexpectedResponse), undefined)
  }
  const sender = { id, url }
  for (const type of [null, 'constructor', ['setHostSignals'], { toString: null, valueOf: null }]) {
    assert.equal(listener({ type, value: true }, sender, unexpectedResponse), undefined)
  }
  assert.equal(unexpectedResponse.mock.callCount(), 0)
  assert.equal(writes, 0)
  const response = await new Promise(resolve =>
    assert.equal(listener({ type: 'setHostSignals', value: true }, sender, resolve), true))
  assert.deepEqual(response, { ok: false })
  assert.equal(writes, 1)
  const inspect = message => new Promise(resolve =>
    assert.equal(listener({ type: 'inspect', ...message }, sender, resolve), true))
  const first = await inspect({})
  assert.equal(first.data.protection.state, 'disabled')
  assert.deepEqual(first.data.domainLists.blockedDomains, blockedDomains)
  assert.doesNotMatch(JSON.stringify(first), /protectionIntent|verifiedLists/)
  installedListener({ reason: 'update' })
  startupListener()
  const refresh = await inspect({ includeDomainLists: false })
  assert.deepEqual(refresh, { ok: true, data: { ...first.data, domainLists: {} } })
  const filtering = await inspect({ includeDomainLists: false, includeFiltering: true, includeExceptions: true })
  assert.deepEqual(filtering.data.filtering.requested, {
    adBlockingEnabled: false, trackerBlockingEnabled: false, exceptions: [], valid: true
  })
  const compact = await inspect({ includeDomainLists: false, includeFiltering: true })
  assert.equal(compact.data.filtering.requested.exceptions, undefined)
  assert.equal(compact.data.filtering.requested.valid, undefined)
  assert.equal(compact.data.filtering.state, 'ready')
  // 최초 확인과 이후 일반 검사 네 번에서 실제 브라우저 규칙을 읽는다.
  assert.equal(ruleReads, 5)
  const optionsSender = { id, url: `chrome-extension://${id}/options/index.html` }
  for (const type of ['inspect', 'inspectPrivacy', 'getActivity', 'setHostSignals', 'getDashboardProtection',
    'getDownloadStatus', 'inspectDownloads', 'setDownloadEnabled']) {
    assert.equal(listener({ type }, optionsSender, unexpectedResponse), undefined)
  }
  assert.equal(listener({ type: 'setDomainLists', value: {} }, optionsSender, unexpectedResponse), undefined)
  assert.equal(listener({ type: 'getEditorSettings' }, sender, unexpectedResponse), undefined)
  const editor = await new Promise(resolve =>
    assert.equal(listener({ type: 'getEditorSettings' }, optionsSender, resolve), true))
  assert.equal(editor.ok, true)
  assert.deepEqual(editor.data.domainLists.blockedDomains, blockedDomains)
  assert.deepEqual(editor.data.filtering.requested.exceptions, [])
  assert.doesNotMatch(JSON.stringify(editor), /hostname|risks?|verifiedLists/)
  const getEnabledRulesets = chromeMock.declarativeNetRequest.getEnabledRulesets
  chromeMock.declarativeNetRequest.getEnabledRulesets = async () => { throw Error('private DNR error') }
  for (const [type, origin] of [['getFilteringStatus', sender], ['refreshFiltering', sender],
    ['getDashboardProtection', sender], ['getEditorSettings', optionsSender]]) {
    const replies = []
    const result = await new Promise(resolve => assert.equal(listener({ type }, origin, data => {
      replies.push(data)
      resolve(data)
    }), true))
    assert.equal(result.ok, true)
    assert.equal((result.data.filtering ?? result.data).state, 'failed')
    assert.doesNotMatch(JSON.stringify(result), /private DNR error/)
    await Promise.resolve()
    assert.equal(replies.length, 1)
  }
  chromeMock.declarativeNetRequest.getEnabledRulesets = getEnabledRulesets
  assert.equal((await inspect({ includeFiltering: true })).data.filtering.state, 'ready')
  assert.equal(listener({ type: 'inspectDownloads', item: {} }, sender, unexpectedResponse), undefined)
  const download = await new Promise(resolve =>
    assert.equal(listener({ type: 'inspectDownloads' }, sender, resolve), true))
  assert.deepEqual(download, { ok: true, data: { status: 'disabled' } })
  const incognito = await new Promise(resolve =>
    listener({ type: 'inspectDownloads' }, { ...sender, tab: { incognito: true } }, resolve))
  assert.deepEqual(incognito, { ok: true, data: { status: 'excluded' } })
  assert.equal(downloadSearches, 0)
  storageListener({ domainLists: {} }, 'sync')
  storageListener({ showHostSignals: {} }, 'local')
  assert.strictEqual((await inspect({})).data.domainLists, first.data.domainLists)
  storageListener({ domainLists: {} }, 'local')
  assert.notStrictEqual((await inspect({})).data.domainLists, first.data.domainLists)
  Object.defineProperty(chromeMock, 'tabs', {
    get() { throw new Error('private synchronous Chrome error') }
  })
  const synchronousFailure = await new Promise(resolve =>
    assert.equal(listener({ type: 'inspect' }, sender, resolve), true))
  assert.deepEqual(synchronousFailure, { ok: false })
})
