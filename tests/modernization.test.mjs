import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import fs from 'node:fs'
import { domainToASCII, domainToUnicode, fileURLToPath } from 'node:url'
import { getDomainBoundary } from '../src/core/domain-boundary.mjs'
import { decodeLabel } from '../src/core/idn.mjs'
import { assessUrlRisk } from '../src/core/risk-engine.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'
import { inspectActiveTab } from '../src/background/inspection.mjs'
import { BRAND_RULE_ORDER, BRAND_RULE_POINTS, EVIDENCE_POINTS } from '../src/rules/risk-policy.mjs'

test('Punycode matches Node IDNA on valid labels and preserves malformed labels', () => {
  for (const input of ['mañana', 'bücher', '한글', '日本語', 'παράδειγμα', 'aé中한', 'é'.repeat(57)]) {
    const ascii = domainToASCII(input)
    assert.ok(ascii.startsWith('xn--') && ascii.length <= 63, input)
    assert.equal(decodeLabel(ascii), domainToUnicode(ascii))
  }
  for (const invalid of ['xn--', 'xn--abc-', 'xn--abc!', 'xn--a0', 'xn--' + '9'.repeat(59), 'xn--' + 'a'.repeat(60)]) {
    assert.equal(decodeLabel(invalid), invalid)
  }
  assert.equal(decodeLabel('xn---9ca'), domainToUnicode('xn---9ca'))
})

test('adjacent transposition is limited to a registrable brand label with corroboration', () => {
  // URL 문자열만 분석하고 대상에는 접속하지 않는다.
  assert.ok(assessUrlRisk('https://goolge.co.uk/signin').evidence.some(e => e.reason === 'typo'))
  assert.equal(assessUrlRisk('https://goolge.co.uk/about').score, 0)
  assert.equal(assessUrlRisk('https://goolge.example.com/signin').score, 0)
  assert.equal(assessUrlRisk('https://golgoe.co.uk/signin').score, 0)
  const tied = assessUrlRisk('https://paypal.com.github.com.example.test/')
  assert.equal(tied.evidence.find(e => e.code === 'brandImitation')?.brand, 'GitHub')
  const weights = BRAND_RULE_ORDER.map(reason => BRAND_RULE_POINTS[reason])
  assert.deepEqual(weights, [...weights].sort((a, b) => b - a))
})

test('inspection batches settings, keeps old schema and reports damaged list entries', async () => {
  const calls = []
  const data = {
    showHostSignals: false,
    domainLists: { blockedDomains: ['DEMO.EXAMPLE.TEST.', 'invalid/path'], exceptionDomains: [] }
  }
  const store = createSettingsStore({
    async get(keys) {
      calls.push(keys)
      return Object.fromEntries([keys].flat().map(key => [key, data[key]]))
    }
  })
  const response = await inspectActiveTab({ async query() { return [{ url: 'https://demo.example.test/' }] } }, store)
  assert.deepEqual(calls, [['showHostSignals', 'domainLists']])
  assert.equal(response.showHostSignals, false)
  assert.equal(response.risk.listMatch.type, 'userBlocked')
  assert.ok(response.risk.notChecked.includes('userLists'))
  assert.deepEqual(response.domainLists.blockedDomains, ['demo.example.test'])
  assert.doesNotMatch(JSON.stringify(response), /verifiedLists|invalid\/path/)
  data.showHostSignals = 'bad'
  assert.equal((await store.getSettings()).showHostSignals, true)
})

test('settings distinguish initial, complete, missing, invalid and partially damaged lists', async () => {
  let state = {}
  const store = createSettingsStore({ async get() { return state } })
  const blockedDomains = ['blocked.example.test']
  const exceptionDomains = ['allowed.example.test']
  const issue = (list, status) => ({ list, status })
  const cases = [
    [{}, [], [], []],
    [{ domainLists: { blockedDomains: [], exceptionDomains: [] } }, [], [], []],
    [{ domainLists: { blockedDomains, exceptionDomains } }, blockedDomains, exceptionDomains, []],
    [{ domainLists: { exceptionDomains } }, [], exceptionDomains, [issue('blockedDomains', 'missing')]],
    [{ domainLists: { blockedDomains } }, blockedDomains, [], [issue('exceptionDomains', 'missing')]],
    [{ domainLists: {} }, [], [], [issue('blockedDomains', 'missing'), issue('exceptionDomains', 'missing')]],
    [{ domainLists: { blockedDomains: 'invalid', exceptionDomains: null } }, [], [],
      [issue('blockedDomains', 'invalid'), issue('exceptionDomains', 'invalid')]],
    [{ domainLists: { blockedDomains: [...blockedDomains, 'fixture/path'], exceptionDomains } },
      blockedDomains, exceptionDomains, [issue('blockedDomains', 'partial')]],
    [{ domainLists: null }, [], [], [{ status: 'invalidContainer' }]]
  ]
  for (const [data, blocked, allowed, issues] of cases) {
    state = data
    const { domainLists } = await store.getSettings()
    assert.deepEqual(domainLists, {
      blockedDomains: blocked, exceptionDomains: allowed,
      ...(issues.length ? { userListsPartial: true, userListIssues: issues } : {})
    }, JSON.stringify(data))
    assert.deepEqual(await store.getDomainLists(), domainLists)
  }
})

test('manifest entry resources, Chrome floor and translated evidence remain available', () => {
  const read = file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const manifest = JSON.parse(read('manifest.json'))
  assert.equal(manifest.minimum_chrome_version, '123')
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual(manifest.permissions, ['activeTab', 'storage', 'declarativeNetRequest', 'scripting'])
  assert.equal(manifest.host_permissions, undefined)
  assert.ok(manifest.content_security_policy.extension_pages.includes("connect-src 'none'"))
  for (const file of ['background/rule-manager.mjs', 'core/rule-compiler.mjs', 'rules/protection-policy.mjs']) {
    assert.ok(read(file))
  }
  assert.ok(read(manifest.background.service_worker))
  const popup = read(manifest.action.default_popup)
  for (const match of popup.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) assert.ok(read(`popup/${match[1]}`))
  const en = JSON.parse(read('_locales/en/messages.json'))
  const ko = JSON.parse(read('_locales/ko/messages.json'))
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort())
  for (const key of [
    ...Object.keys(EVIDENCE_POINTS).map(code => `evidence_${code}`),
    ...BRAND_RULE_ORDER.map(reason => `evidence_brandImitation_${reason}`),
    ...['missing', 'invalid', 'partial', 'invalidContainer'].map(status => `domainListIssue_${status}`),
    ...['disabled', 'active', 'enabledEmpty', 'needsRepair', 'unverified', 'updateFailed',
      'unsupportedRule', 'quotaExceeded', 'updating'].map(status => `protection_${status}`),
    'protectionUnsupportedHost',
    'protectionRuleCount', 'protectionExceptionCount', 'protectionDataAvailable', 'protectionDataUnavailable',
    ...Array.from(popup.matchAll(/data-i18n="([^"]+)"/g), match => match[1])
  ]) {
    assert.ok(en[key]?.message && ko[key]?.message, key)
    assert.deepEqual(en[key].placeholders, ko[key].placeholders, key)
  }
})

test('verified domain lists are reused across Storage clones and rebuilt after changes or restart', async () => {
  let data = { domainLists: { blockedDomains: ['first.example.test'], exceptionDomains: [] } }
  let canSave = true
  let reads = 0
  const area = {
    async get() { reads++; return structuredClone(data) },
    async set(value) {
      if (!canSave) throw new Error('Storage write failed')
      data = structuredClone(value)
    }
  }
  const store = createSettingsStore(area)
  const first = await store.getSettings()
  assert.strictEqual((await store.getSettings()).verifiedLists, first.verifiedLists)
  assert.equal(reads, 2)
  canSave = false
  await assert.rejects(store.setDomainLists({ blockedDomains: 'second.example.test', exceptionDomains: '' }))
  assert.strictEqual((await store.getSettings()).verifiedLists, first.verifiedLists)
  canSave = true
  await store.setDomainLists({ blockedDomains: 'second.example.test', exceptionDomains: '' })
  const second = await store.getSettings()
  assert.deepEqual(second.domainLists.blockedDomains, ['second.example.test'])
  assert.notStrictEqual(second.verifiedLists, first.verifiedLists)
  const restarted = await createSettingsStore(area).getSettings()
  assert.deepEqual(restarted, second)
  assert.notStrictEqual(restarted.verifiedLists, second.verifiedLists)

  // 이벤트가 도착하기 전에도 실제 저장소가 바뀌면 이전 Set을 쓰지 않는다.
  data.domainLists = { blockedDomains: ['second.example.test', 'x'.repeat(500_000)] }
  const damaged = await store.getSettings()
  assert.deepEqual(damaged.domainLists.userListIssues, [
    { list: 'blockedDomains', status: 'partial' },
    { list: 'exceptionDomains', status: 'missing' }
  ])
  assert.deepEqual([...damaged.verifiedLists.blocked.domains], ['second.example.test'])
  assert.notStrictEqual((await store.getSettings()).verifiedLists, damaged.verifiedLists)
  data.domainLists = { blockedDomains: ['second.example.test'], exceptionDomains: [] }
  await store.getSettings()
  data.domainLists = Object.assign([], data.domainLists)
  assert.deepEqual((await store.getDomainLists()).userListIssues, [{ status: 'invalidContainer' }])
})

test('pending Storage reads cannot overwrite a newer verified domain snapshot', async () => {
  const reads = []
  const store = createSettingsStore({ get: () => new Promise(resolve => reads.push(resolve)) })
  const state = entries => ({ domainLists: { blockedDomains: entries, exceptionDomains: [] } })
  const old = store.getSettings()
  store.invalidateDomainLists()
  const newer = store.getSettings()
  const overlapping = store.getSettings()
  reads[1](state(['new.example.test']))
  reads[2](state(['new.example.test']))
  const fresh = await newer
  assert.strictEqual((await overlapping).verifiedLists, fresh.verifiedLists)
  reads[0](state(['old.example.test']))
  assert.deepEqual((await old).domainLists.blockedDomains, ['old.example.test'])
  const latest = store.getSettings()
  reads[3](state(['new.example.test']))
  assert.strictEqual((await latest).verifiedLists, fresh.verifiedLists)
})

test('overlapping settings writes use the latest persisted lists and retain host signal changes', async () => {
  const data = {}
  const writes = []
  const store = createSettingsStore({
    async get() { return structuredClone(data) },
    set(value) {
      return new Promise(resolve => writes.push(() => {
        Object.assign(data, structuredClone(value))
        resolve()
      }))
    }
  })
  const first = store.setDomainLists({ blockedDomains: 'first.example.test', exceptionDomains: '' })
  const toggle = store.setHostSignals(false)
  const second = store.setDomainLists({ blockedDomains: 'second.example.test', exceptionDomains: '' })
  writes[0]()
  writes[1]()
  await Promise.all([first, toggle])
  const original = await store.getSettings()
  assert.equal(original.showHostSignals, false)
  assert.deepEqual(original.domainLists.blockedDomains, ['first.example.test'])
  writes[2]()
  await second
  const current = await store.getSettings()
  assert.equal(current.showHostSignals, false)
  assert.deepEqual([...current.verifiedLists.blocked.domains], ['second.example.test'])
})

test('the bundled PSL is reproducible and preserves public, private, wildcard and exception rules', () => {
  const script = fileURLToPath(new URL('../scripts/prepare-psl.mjs', import.meta.url))
  execFileSync(process.execPath, [script, '--check'])
  const cases = [
    ['www.example.co.uk', 'co.uk', 'example.co.uk', 1],
    ['sample.github.io', 'github.io', 'sample.github.io', 0],
    ['x.example.ck', 'example.ck', 'x.example.ck', 0],
    ['a.www.ck', 'ck', 'www.ck', 1],
    ['www.xn--85x722f.xn--55qx5d.cn', 'xn--55qx5d.cn', 'xn--85x722f.xn--55qx5d.cn', 1]
  ]
  for (const [hostname, publicSuffix, registrableDomain, subdomainDepth] of cases) {
    assert.deepEqual(getDomainBoundary(hostname), { publicSuffix, registrableDomain, subdomainDepth }, hostname)
  }
  assert.equal(getDomainBoundary('example.test'), null)
})

test('filtering settings reuse only the canonical value found in the current Storage read', async () => {
  let persisted = { adBlockingEnabled: true, trackerBlockingEnabled: false, exceptions: ['first.example.test'] }
  let reads = 0
  const store = createSettingsStore({
    async get() { reads++; return { filteringSettings: structuredClone(persisted) } }
  })
  const initial = await store.getFilteringSettings()
  assert.strictEqual((await store.getSettings({ includeFilteringIntent: true })).filteringIntent, initial)
  assert.equal(reads, 2)
  assert.throws(() => initial.exceptions.push('other.example.test'), TypeError)

  // 변경 이벤트를 받기 전이어도 실제로 읽은 예외와 스위치를 사용한다.
  persisted = { ...persisted, trackerBlockingEnabled: true, exceptions: ['second.example.test'] }
  const changed = await store.getFilteringSettings()
  assert.deepEqual(changed.exceptions, ['second.example.test'])
  assert.equal(changed.trackerBlockingEnabled, true)
  assert.notStrictEqual(changed, initial)
  assert.strictEqual(await store.getFilteringSettings(), changed)

  persisted = { ...persisted, exceptions: ['second.example.test', 'bad/path'] }
  assert.equal((await store.getFilteringSettings()).valid, false)
  persisted = { ...persisted, exceptions: ['SECOND.EXAMPLE.TEST.'] }
  const noncanonical = await store.getFilteringSettings()
  assert.equal(noncanonical.valid, true)
  assert.deepEqual(noncanonical.exceptions, changed.exceptions)
  assert.notStrictEqual(await store.getFilteringSettings(), noncanonical)

  persisted = undefined
  assert.deepEqual(await store.getFilteringSettings(), {
    adBlockingEnabled: false, trackerBlockingEnabled: false, exceptions: [], valid: true
  })
})

test('overlapping filtering reads validate their own value even when the old read finishes last', async () => {
  const old = { adBlockingEnabled: true, trackerBlockingEnabled: false, exceptions: ['old.example.test'] }
  let current = { ...old, exceptions: ['a.example.test', 'b.example.test'] }
  const { promise, resolve } = Promise.withResolvers()
  let pending = true
  const store = createSettingsStore({
    async get() {
      if (pending) {
        pending = false
        return promise
      }
      return { filteringSettings: structuredClone(current) }
    }
  })
  const delayed = store.getFilteringSettings()
  assert.deepEqual((await store.getFilteringSettings()).exceptions, current.exceptions)
  resolve({ filteringSettings: old })
  assert.deepEqual((await delayed).exceptions, old.exceptions)
  const fresh = await store.getFilteringSettings()
  assert.deepEqual(fresh.exceptions, current.exceptions)
  assert.strictEqual(await store.getFilteringSettings(), fresh)
  assert(Object.isFrozen(fresh.exceptions))

  current = { ...current, exceptions: [...current.exceptions].reverse() }
  const normalized = await store.getFilteringSettings()
  assert.notStrictEqual(normalized, fresh)
  assert.deepEqual(normalized.exceptions, fresh.exceptions)
})

test('editing baselines guard both writes against newer values even without Storage events', async () => {
  const stored = {
    filteringSettings: { adBlockingEnabled: true, trackerBlockingEnabled: false, exceptions: ['first.example.test'] },
    domainLists: { blockedDomains: ['first.example.test'], exceptionDomains: [] }
  }
  let writes = 0
  const store = createSettingsStore({
    async get() { return structuredClone(stored) },
    async set(values) { writes++; Object.assign(stored, structuredClone(values)) }
  })
  const firstFilter = await store.getFilteringSettings()
  const firstDomain = await store.getDomainLists()
  const filterDraft = { adBlockingEnabled: false, trackerBlockingEnabled: true, exceptions: 'draft.example.test' }
  const domainDraft = { blockedDomains: 'draft.example.test', exceptionDomains: '' }
  stored.filteringSettings.exceptions.push('bad/path')
  delete stored.domainLists.exceptionDomains
  assert.equal(await store.setFilteringSettings(filterDraft, firstFilter), null)
  assert.equal(await store.setDomainLists(domainDraft, firstDomain), null)
  stored.filteringSettings.exceptions = ['external.example.test']
  stored.domainLists.exceptionDomains = ['external.example.test']
  assert.equal(await store.setFilteringSettings(filterDraft, firstFilter), null)
  assert.equal(await store.setDomainLists(domainDraft, firstDomain), null)
  assert.equal(writes, 0)
  assert.deepEqual(stored.filteringSettings.exceptions, ['external.example.test'])
  assert.deepEqual(stored.domainLists.exceptionDomains, ['external.example.test'])
  assert.deepEqual((await store.setFilteringSettings(filterDraft, await store.getFilteringSettings())).exceptions, ['draft.example.test'])
  assert.deepEqual((await store.setDomainLists(domainDraft, await store.getDomainLists())).blockedDomains, ['draft.example.test'])
  assert.equal(writes, 2)
})
