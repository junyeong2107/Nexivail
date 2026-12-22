import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createFilteringManager } from '../src/background/filtering-manager.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'
import { FILTER_EXCEPTION_ID, FILTER_RULESETS } from '../src/rules/filtering-policy.mjs'
import { convertRules } from '../scripts/prepare-filter-rules.mjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'

const ads = FILTER_RULESETS.ads
const trackers = FILTER_RULESETS.trackers
const change = (adBlockingEnabled, trackerBlockingEnabled, exceptions = '') =>
  ({ adBlockingEnabled, trackerBlockingEnabled, exceptions })

function fixture() {
  const data = { protectionEnabled: true, protectionAwaitingLists: false, domainLists: { blockedDomains: ['block.test'], exceptionDomains: [] } }
  const security = compileProtectionRules(['block.test'])[0]
  const enabled = new Set(['another-static-set'])
  const rules = new Map([[security.id, security]])
  const events = []
  const failure = {}
  let onChange = () => {}
  const settings = createSettingsStore({
    async get(key) { return { [key]: structuredClone(data[key]) } },
    async set(values) {
      if (failure.storage) throw Error('storage failed')
      Object.assign(data, structuredClone(values))
      onChange()
    }
  })
  const dnr = {
    async getEnabledRulesets() { return [...enabled] },
    async getDynamicRules(filter) { return structuredClone([...rules.values()].filter(r => filter.ruleIds.includes(r.id))) },
    async updateDynamicRules(update) {
      events.push('exceptions')
      if (failure.dynamic) throw Error('dynamic failed')
      for (const id of update.removeRuleIds) rules.delete(id)
      for (const rule of update.addRules) rules.set(rule.id, rule)
    },
    async updateEnabledRulesets(update) {
      events.push('static')
      if (failure.static) throw Error('static quota')
      for (const id of update.disableRulesetIds) enabled.delete(id)
      for (const id of update.enableRulesetIds) enabled.add(id)
    }
  }
  const start = () => {
    const manager = createFilteringManager(dnr, settings)
    onChange = manager.settingsChanged
    return manager
  }
  return { data, security, enabled, rules, events, failure, dnr, start, manager: start() }
}

test('components convert deterministically and preserve narrowly supported exceptions', () => {
  const filters = '!\n||ads.example.test^\n||ads.example.test^$third-party\n||skip.example.test^\n||other.test/path$script\n'
  const exceptions = '@@||child.skip.example.test/path$script,sitekey=key\n@@/generic/ad/*$script,domain=site.example.test\n@@||site.example.test/normal$document'
  const expected = convertRules([filters], [exceptions], ['ads.example.test', 'skip.example.test'], 'ads')
  assert.deepEqual(convertRules([filters], [exceptions], ['skip.example.test', 'ads.example.test'], 'ads'), expected)
  assert.deepEqual(expected.rules[0].condition.requestDomains, ['ads.example.test'])
  assert.equal(expected.rules[0].condition.excludedInitiatorDomains, undefined)
  assert.deepEqual(expected.rules[1].condition.initiatorDomains, ['site.example.test'])
  assert.equal(expected.rules[0].condition.domainType, 'thirdParty')
  assert.equal(expected.rules[2].action.type, 'allowAllRequests')
  assert.ok(expected.rules.every(rule => rule.priority < 10 && !rule.condition.regexFilter))
  assert.equal(expected.stats.duplicate, 1)
  assert.equal(expected.stats.unsupported, 1)
  assert.throws(() => convertRules([filters], ['@@/path*$unknown-option'], ['ads.example.test'], 'ads'))
  assert.throws(() => convertRules([filters], [], ['ads.example.test'], 'ads', 0))
})

test('filter sets default off, switch independently, and repair an update resetting static IDs', async () => {
  const { manager, start, enabled, events, rules, security, data } = fixture()
  assert.deepEqual((await manager.initialize()).enabled, [])
  assert.equal(events.length, 0)
  assert.deepEqual((await manager.save(change(true, false))).enabled, [ads])
  assert.deepEqual((await manager.save(change(false, true))).enabled, [trackers])
  assert.deepEqual((await manager.save(change(true, true, 'SITE.example.test.'))).enabled, [ads, trackers])
  assert.equal(rules.get(FILTER_EXCEPTION_ID).action.type, 'allow')
  const ruleDomains = rules.get(FILTER_EXCEPTION_ID).condition.initiatorDomains
  const savedDomains = (await manager.readStatus(true)).requested.exceptions
  assert.deepEqual(ruleDomains, ['site.example.test'])
  assert.deepEqual(ruleDomains, savedDomains)
  assert.notStrictEqual(ruleDomains, savedDomains)
  assert(Object.isFrozen(savedDomains))
  assert.ok(rules.get(FILTER_EXCEPTION_ID).priority < security.priority)
  assert.ok(enabled.has('another-static-set'))
  const count = events.length
  assert.deepEqual((await manager.refresh()).enabled, [ads, trackers])
  assert.equal(events.length, count)
  enabled.delete(ads)
  enabled.delete(trackers)
  assert.deepEqual((await start().initialize()).enabled, [ads, trackers])
  assert.equal(data.protectionEnabled, true)
  assert.deepEqual(rules.get(security.id), security)
})

test('storage and DNR errors remain distinct from applied state and can be retried', async () => {
  const { manager, failure, enabled, rules, events } = fixture()
  failure.storage = true
  await assert.rejects(manager.save(change(true, false)), /storage failed/)
  assert.equal(events.length, 0)
  failure.storage = false
  failure.dynamic = true
  const failed = await manager.save(change(true, false, 'site.test'))
  assert.equal(failed.state, 'failed')
  assert.deepEqual(failed.enabled, [])
  assert.equal(enabled.has(ads), false)
  failure.dynamic = false
  failure.static = true
  assert.equal((await manager.refresh()).state, 'failed')
  assert.ok(rules.has(FILTER_EXCEPTION_ID))
  failure.static = false
  assert.equal((await manager.refresh()).state, 'ready')
  assert.ok(enabled.has(ads))
  failure.dynamic = true
  assert.deepEqual((await manager.save(change(false, false))).enabled, [])
})

test('concurrent requests settle in order without duplicate DNR updates', async () => {
  const { manager, events, data } = fixture()
  await manager.initialize()
  await Promise.all([manager.save(change(true, false)), manager.save(change(false, true)), manager.save(change(false, true))])
  assert.deepEqual((await manager.refresh()).enabled, [trackers])
  assert.deepEqual(events, ['static', 'static'])
  data.filteringSettings = { adBlockingEnabled: 'invalid' }
  const status = await manager.settingsChanged()
  assert.equal(status.state, 'needsRepair')
  assert.deepEqual(status.enabled, [trackers])
  await assert.rejects(manager.save(change(false, false, '*')), TypeError)
  assert.deepEqual((await manager.save(change(false, false))).enabled, [])
})

test('manifest declares packaged disabled filter sets and generated files are reproducible', () => {
  const manifest = JSON.parse(readFileSync(new URL('../src/manifest.json', import.meta.url)))
  assert.equal(manifest.version, '0.5.1')
  assert.deepEqual(manifest.optional_permissions, ['downloads'])
  assert.deepEqual(manifest.permissions, ['activeTab', 'storage', 'declarativeNetRequest', 'scripting'])
  assert.deepEqual(manifest.declarative_net_request.rule_resources.map(({ id, enabled }) => [id, enabled]), [
    [ads, false], [trackers, false]
  ])
  for (const { path } of manifest.declarative_net_request.rule_resources) {
    const rules = JSON.parse(readFileSync(new URL('../src/' + path, import.meta.url)))
    assert.ok(rules.some(rule => rule.action.type === 'block'))
    assert.ok(rules.every(rule => rule.priority < 10 && !rule.condition.regexFilter))
  }
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/prepare-filter-rules.mjs', import.meta.url)), '--check'])
  assert.match(readFileSync(new URL('../src/rules/filter-data-NOTICE.txt', import.meta.url), 'utf8'), /The EasyList authors/)
})

test('late external settings change prevents stale enable and schedules a single follow-up', async () => {
  const { manager, dnr, data, events } = fixture()
  await manager.initialize()
  const getRules = dnr.getDynamicRules
  const { promise: started, resolve: entered } = Promise.withResolvers()
  const { promise: resume, resolve: release } = Promise.withResolvers()
  dnr.getDynamicRules = async filter => {
    entered()
    await resume
    return getRules(filter)
  }
  const saving = manager.save(change(true, true, 'saved.test'))
  await started
  data.filteringSettings = { ...change(false, true), exceptions: ['new.test'] }
  const scheduled = manager.settingsChanged()
  assert.strictEqual(manager.settingsChanged(), scheduled)
  assert.equal(manager.getStatus().state, 'updating')
  assert.equal(manager.getStatus().exceptionsApplied, null)
  release()
  await saving
  assert.deepEqual((await scheduled).enabled, [trackers])
  assert.deepEqual((await scheduled).requested.exceptions, ['new.test'])
  assert.deepEqual(events, ['exceptions', 'static'])
  assert.equal(manager.getStatus().requested.exceptions, undefined)
})

test('filter options validate both booleans and bounded hostname lists before storing', async () => {
  const { manager, data } = fixture()
  await manager.initialize()
  await assert.rejects(manager.save(change(true, 'true')), TypeError)
  await assert.rejects(manager.save(change(true, false, '127.0.0.1')), TypeError)
  await assert.rejects(manager.save(change(true, false, 'site.test\n'.repeat(51))), TypeError)
  assert.equal(data.filteringSettings, undefined)
  await manager.save(change(true, false, '예시.test\nEXAMPLE.TEST.\nexample.test'))
  assert.deepEqual(data.filteringSettings.exceptions, ['example.test', 'xn--vv4b11d.test'])
})

test('filtering dynamic status and form messages are available in Korean and English', () => {
  for (const locale of ['en', 'ko']) {
    const translations = JSON.parse(readFileSync(new URL(`../src/_locales/${locale}/messages.json`, import.meta.url)))
    for (const key of ['filtering_ready', 'filtering_failed', 'filtering_updating', 'filtering_needsRepair',
      'filteringActive', 'filteringVersion', 'filteringNone', 'filteringUnknown', 'filteringSaveError']) {
      assert.ok(translations[key]?.message, `${locale}: ${key}`)
    }
  }
})

test('verified status reconciles fresh storage before a delayed event arrives', async () => {
  const { manager, data } = fixture()
  await manager.save(change(true, false, 'site.test'))
  data.filteringSettings = { ...change(false, true), exceptions: ['new.test'] }
  const status = await manager.readStatus(true)
  assert.equal(status.state, 'ready')
  assert.deepEqual(status.enabled, [trackers])
  assert.deepEqual(status.requested.exceptions, ['new.test'])
  assert.equal(status.exceptionsApplied, true)
  assert.deepEqual((await manager.settingsChanged()).enabled, [trackers])
  assert.equal((await manager.readStatus()).exceptionsApplied, true)
})

test('an explicit read repairs missing static and exception rules with unchanged Storage', async () => {
  const { manager, enabled, rules, events } = fixture()
  await manager.save(change(true, false, 'site.test'))
  enabled.delete(ads)
  rules.delete(FILTER_EXCEPTION_ID)
  assert.equal((await manager.readStatus()).state, 'ready')
  assert.ok(enabled.has(ads))
  assert.deepEqual(rules.get(FILTER_EXCEPTION_ID).condition.initiatorDomains, ['site.test'])
  events.length = 0
  assert.equal((await manager.readStatus()).state, 'ready')
  assert.deepEqual(events, [])
})

test('an external write during DNR without a Storage notification cannot confirm the old intent', async () => {
  const { manager, dnr, data, enabled, rules } = fixture()
  await manager.initialize()
  const apply = dnr.updateDynamicRules
  dnr.updateDynamicRules = async update => {
    dnr.updateDynamicRules = apply
    await apply(update)
    data.filteringSettings = { ...change(false, true), exceptions: ['new.test'] }
  }
  let observed
  const saved = await manager.save(change(true, false, 'old.test'), (_, __, status) => { observed = status })
  assert.notEqual(observed.state, 'ready')
  assert.notEqual(saved.state === 'ready' && saved.requested.adBlockingEnabled, true)
  const current = await manager.readStatus(true)
  assert.deepEqual(current.enabled, [trackers])
  assert.ok(!enabled.has(ads))
  assert.deepEqual(rules.get(FILTER_EXCEPTION_ID).condition.initiatorDomains, ['new.test'])
})

test('failed DNR read cannot reuse a ready snapshot', async () => {
  const { manager, dnr } = fixture()
  await manager.save(change(true, false))
  dnr.getDynamicRules = async () => { throw Error('DNR unavailable') }
  const status = await manager.readStatus()
  assert.equal(status.state, 'failed')
  assert.equal(status.exceptionsApplied, null)
})

test('a silent external write during static update schedules a correction', async () => {
  const { manager, dnr, data, events } = fixture()
  await manager.initialize()
  const apply = dnr.updateEnabledRulesets
  dnr.updateEnabledRulesets = async update => {
    dnr.updateEnabledRulesets = apply
    await apply(update)
    data.filteringSettings = { ...change(false, true), exceptions: [] }
  }
  let observed
  await manager.save(change(true, false), (_, __, status) => { observed = status })
  assert.notEqual(observed.state, 'ready')
  const current = await manager.readStatus()
  assert.equal(current.state, 'ready')
  assert.deepEqual(current.enabled, [trackers])
  assert.deepEqual(events, ['static', 'static'])
})

test('PSL public and private suffixes cannot become site exceptions, including old stored rules', async () => {
  const { manager, data, rules } = fixture()
  await manager.save(change(true, false, 'tenant.github.io\nlocalhost\ncustom.internal'))
  const rule = rules.get(FILTER_EXCEPTION_ID)
  rule.condition.initiatorDomains.push('co.uk', 'github.io')
  data.filteringSettings.exceptions.push('co.uk', 'github.io')
  assert.equal((await manager.settingsChanged()).state, 'needsRepair')
  assert.deepEqual(rules.get(FILTER_EXCEPTION_ID).condition.initiatorDomains, ['custom.internal', 'localhost', 'tenant.github.io'])
  for (const name of ['co.kr', 'co.uk', 'github.io', '[::1]', '127.0.0.1']) {
    await assert.rejects(manager.save(change(true, false, name)), TypeError)
  }
})

test('scoped source exceptions retain URL and resource constraints instead of exempting a site', () => {
  const { rules } = convertRules(['||ad.example.test^'], [
    '@@||ad.example.test/approved.js$script,third-party,domain=publisher.test|~sub.publisher.test'
  ], ['ad.example.test'], 'ads')
  assert.equal(rules.length, 2)
  assert.deepEqual(rules[1].condition, {
    urlFilter: '||ad.example.test/approved.js', domainType: 'thirdParty', resourceTypes: ['script'],
    requestDomains: ['ad.example.test'], initiatorDomains: ['publisher.test'], excludedInitiatorDomains: ['sub.publisher.test']
  })
})
