import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuleManager } from '../src/background/rule-manager.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'

const lists = (host, exception = '') => ({ blockedDomains: host, exceptionDomains: exception })
const stored = (host, exceptions = []) => ({ blockedDomains: [host], exceptionDomains: exceptions })
const foreign = { id: 23, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^https://foreign\\.test/' } }

test('ordinary protection status repairs missing and modified rules and rejects stale ready on read failure', async () => {
  const { manager, applied, fail, calls } = fixture({
    protectionEnabled: true, protectionAwaitingLists: false, domainLists: stored('first.test')
  }, [foreign])
  await manager.initialize()
  const [owned] = [...applied.keys()].filter(id => id !== foreign.id)
  applied.delete(owned)
  assert.equal((await manager.getStatus()).ruleCount, 1)
  assert.ok(applied.has(owned))
  applied.get(owned).priority++
  assert.equal((await manager.settingsChanged()).state, 'active')
  assert.deepEqual(applied.get(owned), compileProtectionRules(['first.test'])[0])
  assert.deepEqual(applied.get(foreign.id), foreign)
  fail.query = true
  assert.equal((await manager.getStatus()).state, 'unverified')
  fail.query = false
  const before = calls.length
  assert.equal((await manager.getStatus()).state, 'active')
  assert.equal(calls.length, before)
})

function fixture(initial = {}, initialRules = []) {
  const data = structuredClone(initial)
  const applied = new Map(initialRules.map(rule => [rule.id, structuredClone(rule)]))
  const calls = []
  const counts = { storageGet: 0, ruleGet: 0 }
  const fail = {}
  const area = {
    async get(keys) {
      counts.storageGet++
      if (fail.read) throw Error('Storage read failed')
      fail.beforeRead?.(keys)
      return structuredClone(Object.fromEntries([keys].flat().filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])))
    },
    async set(values) {
      fail.beforeWrite?.(values)
      if (fail.write) throw Error('Storage write failed')
      Object.assign(data, structuredClone(values))
      fail.afterWrite?.()
    }
  }
  const dnr = {
    async getDynamicRules() {
      counts.ruleGet++
      if (fail.query) throw Error('DNR query failed')
      return structuredClone([...applied.values()])
    },
    async isRegexSupported() { return { isSupported: !fail.regex } },
    async updateDynamicRules(change) {
      calls.push(structuredClone(change))
      if (fail.update) throw Error('DNR update failed')
      if (fail.beforeApply) await fail.beforeApply()
      for (const id of change.removeRuleIds) applied.delete(id)
      for (const rule of change.addRules) {
        assert.ok(!applied.has(rule.id))
        applied.set(rule.id, structuredClone(rule))
      }
    }
  }
  const start = () => createRuleManager(dnr, createSettingsStore(area))
  return { data, applied, calls, counts, fail, dnr, start, manager: start(), settings: createSettingsStore(area) }
}

test('upgrade defaults off, opt-in creates a healthy empty policy, and disable only removes owned rules', async () => {
  const { manager, data, applied, calls } = fixture({}, [foreign])
  assert.equal((await manager.refresh()).state, 'disabled')
  assert.equal(calls.length, 0)
  assert.equal((await manager.setEnabled(true)).state, 'enabledEmpty')
  assert.equal(Object.hasOwn(data, 'domainLists'), false)
  assert.equal(data.protectionAwaitingLists, true)
  await manager.setDomainLists(lists('example.test\nsub.example.test', 'example.test'))
  const state = await manager.getStatus()
  assert.equal(state.state, 'active')
  assert.equal(state.ruleCount, 1)
  assert.equal(state.exceptionCount, 1)
  const rule = [...applied.values()].find(item => item.id !== foreign.id)
  assert.match(rule.condition.regexFilter, /sub\\\.example/)
  const unchanged = await manager.refresh()
  assert.deepEqual(unchanged, state)
  assert.equal(calls.length, 1)
  assert.equal((await manager.setEnabled(false)).state, 'disabled')
  assert.deepEqual([...applied.values()], [foreign])
  assert.deepEqual(calls.at(-1), { removeRuleIds: [rule.id], addRules: [] })
})

test('a failed atomic replacement leaves prior rules and a new worker reconciles from durable intent', async () => {
  const oldRules = compileProtectionRules(['first.test'])
  const { manager, data, applied, calls, fail, start } = fixture({
    protectionEnabled: true, domainLists: stored('first.test')
  }, oldRules)
  assert.equal((await manager.refresh()).state, 'active')
  fail.update = true
  await manager.setDomainLists(lists('second.test'))
  assert.deepEqual(data.domainLists, stored('second.test'))
  assert.deepEqual([...applied.values()], oldRules)
  assert.deepEqual(calls[0].removeRuleIds, [oldRules[0].id])
  assert.equal(calls[0].addRules.length, 1)
  assert.equal((await manager.getStatus()).state, 'updateFailed')
  fail.update = false
  assert.equal((await start().refresh()).state, 'active')
  assert.match([...applied.values()][0].condition.regexFilter, /second/)
})

test('Storage failure prevents DNR writes and an unreadable browser state stays unverified', async () => {
  const { manager, fail, calls, data } = fixture()
  fail.write = true
  await assert.rejects(manager.setEnabled(true), /Storage write failed/)
  assert.equal(Object.hasOwn(data, 'protectionEnabled'), false)
  assert.equal(calls.length, 0)
  fail.query = true
  const status = await manager.refresh()
  assert.equal(status.state, 'unverified')
  assert.equal(status.ruleCount, null)
})

test('missing or damaged active intent preserves prior rules until a valid save or explicit disable', async () => {
  const own = compileProtectionRules(['first.test'])
  const { manager, data, calls, applied } = fixture({ protectionEnabled: true }, own)
  for (const snapshot of [undefined, { blockedDomains: ['second.test'] }, { blockedDomains: ['bad/path'], exceptionDomains: [] }]) {
    data.domainLists = snapshot
    const status = await manager.refresh()
    assert.equal(status.state, 'needsRepair')
    assert.equal(status.ruleCount, 1)
  }
  delete data.protectionEnabled
  assert.equal((await manager.refresh()).state, 'needsRepair')
  assert.equal(calls.length, 0)
  await manager.setEnabled(false)
  assert.equal(applied.size, 0)
})

test('invalid regex and competing quota prevent any partial DNR update', async () => {
  const { dnr, manager, calls, fail } = fixture({ protectionEnabled: true, domainLists: stored('second.test') }, [foreign])
  dnr.MAX_NUMBER_OF_REGEX_RULES = 1
  assert.equal((await manager.refresh()).state, 'quotaExceeded')
  dnr.MAX_NUMBER_OF_REGEX_RULES = 2
  fail.regex = true
  const unsupported = await manager.refresh()
  assert.equal(unsupported.state, 'unsupportedRule')
  assert.equal(unsupported.unsupportedHost, 'second.test')
  assert.equal(calls.length, 0)
})

test('concurrent settings edits serialize and only the most recent durable value survives restart', async () => {
  const { manager, applied, start, fail, calls } = fixture({ protectionEnabled: true, domainLists: stored('old.test') })
  let release
  let entered
  const firstUpdate = new Promise(resolve => { entered = resolve })
  fail.beforeApply = () => {
    fail.beforeApply = undefined
    entered()
    return new Promise(resolve => { release = resolve })
  }
  const first = manager.setDomainLists(lists('first.test'))
  await firstUpdate
  const second = manager.setDomainLists(lists('second.test'))
  const status = manager.getStatus()
  release()
  await Promise.all([first, second])
  assert.equal((await status).state, 'active')
  assert.equal(calls.length, 2)
  assert.match([...applied.values()][0].condition.regexFilter, /second/)
  assert.equal((await start().refresh()).state, 'active')
  assert.equal(calls.length, 2)
})

test('bounds writes during DNR delay and reserves capacity for disabling', async () => {
  const { manager, fail, data, applied } = fixture({ protectionEnabled: true, domainLists: stored('old.test') })
  await manager.initialize()
  let enter
  let release
  const entered = new Promise(resolve => { enter = resolve })
  fail.beforeApply = () => {
    fail.beforeApply = undefined
    enter()
    return new Promise(resolve => { release = resolve })
  }
  const writes = [manager.setDomainLists(lists('first.test'))]
  await entered
  for (let n = 0; n < 7; n++) writes.push(manager.setDomainLists(lists(`queued-${n}.test`)))
  const rejected = await Promise.all(Array.from({ length: 100 }, () => manager.setDomainLists(lists('rejected.test'))))
  assert.equal(rejected.filter(result => result.busy).length, 100)
  const disable = manager.setEnabled(false)
  assert.deepEqual(await manager.setEnabled(false), { busy: true })
  const refresh = manager.settingsChanged()
  for (let n = 0; n < 100; n++) assert.equal(manager.settingsChanged(), refresh)
  release()
  await Promise.all(writes)
  assert.equal((await disable).state, 'disabled')
  assert.deepEqual(data.domainLists, stored('queued-6.test'))
  assert.equal(applied.size, 0)
  assert.equal((await manager.setEnabled(true)).state, 'active')
})

test('does not confirm an applied policy when Storage changed during DNR without an event', async () => {
  const { manager, fail, data, applied } = fixture({ protectionEnabled: true, domainLists: stored('old.test') })
  await manager.initialize()
  fail.beforeApply = () => {
    fail.beforeApply = undefined
    data.domainLists = stored('external.test')
  }
  let reported
  await manager.setDomainLists(lists('other.test'), (_, __, status) => { reported = status })
  assert.equal(reported.state, 'unverified')
  assert.equal((await manager.getStatus()).state, 'active')
  assert.match([...applied.values()][0].condition.regexFilter, /external/)
})

test('an external change during regex validation skips submission of the old snapshot', async () => {
  const { manager, data, dnr, applied, calls } = fixture({ protectionEnabled: true, domainLists: stored('obsolete.test') })
  let release
  let entered
  const callback = new Promise(resolve => { entered = resolve })
  const check = dnr.isRegexSupported
  dnr.isRegexSupported = () => {
    dnr.isRegexSupported = check
    entered()
    return new Promise(resolve => { release = resolve })
  }
  const previous = manager.refresh()
  await callback
  data.domainLists = stored('latest.test')
  const followup = manager.settingsChanged()
  release({ isSupported: true })
  assert.equal((await previous).state, 'unverified')
  assert.equal((await followup).state, 'active')
  assert.equal(calls.length, 1)
  assert.match([...applied.values()][0].condition.regexFilter, /latest/)
})

test('initialization and own Storage notifications share a verification pass', async () => {
  const { manager, calls, counts, fail } = fixture({
    protectionEnabled: true, protectionAwaitingLists: false, domainLists: stored('first.test')
  })
  await manager.initialize()
  await manager.initialize()
  assert.deepEqual(counts, { storageGet: 3, ruleGet: 1 })
  fail.afterWrite = () => { void manager.settingsChanged() }
  await manager.setDomainLists(lists('second.test'))
  assert.equal((await manager.getStatus()).state, 'active')
  assert.deepEqual(counts, { storageGet: 7, ruleGet: 3 })
  assert.equal(calls.length, 2)
  await manager.setDomainLists(lists('second.test'))
  await manager.settingsChanged()
  assert.deepEqual(counts, { storageGet: 9, ruleGet: 5 })
  await manager.refresh()
  assert.deepEqual(counts, { storageGet: 10, ruleGet: 6 })
})

test('a status waiter discards the result if another change is queued while it waits', async () => {
  const { manager, data, fail, applied } = fixture({ protectionEnabled: true, domainLists: stored('initial.test') })
  await manager.initialize()
  let release
  let entered
  const held = new Promise(resolve => { entered = resolve })
  fail.beforeApply = () => {
    fail.beforeApply = undefined
    entered()
    return new Promise(resolve => { release = resolve })
  }
  const edit = manager.setDomainLists(lists('first.test'))
  await held
  const status = manager.getStatus()
  data.domainLists = stored('second.test')
  const followup = manager.settingsChanged()
  release()
  assert.equal((await status).state, 'updating')
  await edit
  assert.equal((await followup).state, 'active')
  assert.match([...applied.values()][0].condition.regexFilter, /second/)
})

test('a failed local write still verifies an external change received during that write', async () => {
  const { manager, data, fail, applied } = fixture({ protectionEnabled: true, domainLists: stored('first.test') })
  await manager.initialize()
  fail.write = true
  fail.beforeWrite = () => {
    data.domainLists = stored('external.test')
    void manager.settingsChanged()
  }
  await assert.rejects(manager.setDomainLists(lists('discarded.test')), /Storage write failed/)
  assert.equal((await manager.getStatus()).state, 'active')
  assert.match([...applied.values()][0].condition.regexFilter, /external/)
})

test('an edit conflict still applies the external intent and preserves unrelated rules', async () => {
  const { manager, settings, data, fail, applied, calls } = fixture({
    protectionEnabled: true, protectionAwaitingLists: false, domainLists: stored('first.test')
  }, [foreign])
  await manager.initialize()
  const expected = await settings.getDomainLists()
  fail.beforeRead = keys => {
    if (keys !== 'domainLists') return
    fail.beforeRead = undefined
    for (const host of ['external.test', 'latest.test']) {
      data.domainLists = stored(host)
      manager.settingsChanged()
    }
  }
  const revision = manager.setDomainLists(lists('unsaved.test'), undefined, expected)
  const status = manager.getStatus()
  assert.deepEqual(await revision, { conflict: true })
  await status
  assert.deepEqual(data.domainLists, stored('latest.test'))
  assert.deepEqual([...applied.values()], [foreign, ...compileProtectionRules(['latest.test'])])
  assert.equal(calls.length, 2)
})

test('an edit conflict honors external disable before the delayed change notification', async () => {
  const { manager, settings, data, applied, calls } = fixture({
    protectionEnabled: true, protectionAwaitingLists: false, domainLists: stored('first.test')
  }, [foreign])
  await manager.initialize()
  const expected = await settings.getDomainLists()
  data.protectionEnabled = false
  data.domainLists = stored('external.test')
  assert.deepEqual(await manager.setDomainLists(lists('unsaved.test'), undefined, expected), { conflict: true })
  assert.deepEqual([...applied.values()], [foreign])
  assert.equal((await manager.settingsChanged()).state, 'disabled')
  assert.deepEqual(data.domainLists, stored('external.test'))
  assert.equal(calls.length, 2)
})

test('inspection compares the lists and toggle it read before trusting confirmed rules', async () => {
  const { manager, data, settings, calls } = fixture({ protectionEnabled: true, domainLists: stored('first.test') })
  await manager.initialize()
  const initial = await settings.getSettings({ includeProtectionIntent: true })
  assert.equal((await manager.getStatusForInspection(initial.protectionIntent)).state, 'active')
  data.domainLists = stored('second.test')
  const fresh = await settings.getSettings({ includeProtectionIntent: true })
  const pending = await manager.getStatusForInspection(fresh.protectionIntent)
  assert.equal(pending.state, 'updating')
  assert.equal(pending.ruleCount, null)
  assert.equal((await manager.getStatus()).state, 'active')
  assert.equal(calls.length, 2)
  assert.equal((await manager.getStatusForInspection(fresh.protectionIntent)).state, 'active')
})

test('first opt-in keeps a list written externally while Chrome rules are being read', async () => {
  const { manager, data, dnr, applied, start } = fixture()
  let entered
  let release
  const held = new Promise(resolve => { entered = resolve })
  const get = dnr.getDynamicRules
  dnr.getDynamicRules = () => {
    dnr.getDynamicRules = get
    entered()
    return new Promise(resolve => { release = resolve })
  }
  const activation = manager.setEnabled(true)
  await held
  data.domainLists = stored('external.test', ['allowed.test'])
  // Chrome Storage 알림이 도착하기 전에 활성화 작업이 계속되는 경우도 검증한다.
  release([])
  assert.equal((await activation).state, 'active')
  assert.deepEqual(data.domainLists, stored('external.test', ['allowed.test']))
  assert.match([...applied.values()][0].condition.regexFilter, /external/)
  await manager.settingsChanged()
  assert.equal((await start().refresh()).state, 'active')
  await manager.setEnabled(false)
  delete data.domainLists
  assert.equal((await manager.setEnabled(true)).state, 'needsRepair')
})

test('an empty first activation survives restart but loses its grant after an external list is applied', async () => {
  const { manager, data, start, applied } = fixture()
  assert.equal((await manager.setEnabled(true)).state, 'enabledEmpty')
  assert.equal(Object.hasOwn(data, 'domainLists'), false)
  const restarted = start()
  assert.equal((await restarted.refresh()).state, 'enabledEmpty')
  assert.equal((await restarted.setEnabled(false)).state, 'disabled')
  assert.equal((await restarted.setEnabled(true)).state, 'enabledEmpty')
  data.domainLists = stored('external.test', ['allowed.test'])
  assert.equal((await restarted.settingsChanged()).state, 'active')
  delete data.domainLists
  assert.equal((await start().refresh()).state, 'needsRepair')
  assert.equal(applied.size, 1)
})

test('regex support is shared only per reconciliation with at most 32 simultaneous requests', async () => {
  const { manager, dnr, applied, calls } = fixture({ protectionEnabled: true })
  let active = 0
  let peak = 0
  const checks = []
  dnr.isRegexSupported = async options => {
    checks.push(options)
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    return { isSupported: true }
  }
  const prefix = 'a'.repeat(63)
  const longHosts = Array.from({ length: 160 }, (_, index) => prefix + '.long' + index + '.example.test')
  const shortHosts = Array.from({ length: 40 }, (_, index) => 'short' + index + '.test')
  await manager.setDomainLists(lists([...longHosts, ...shortHosts].join('\n')))
  assert.equal((await manager.getStatus()).state, 'active')
  assert.equal(checks.length, 41)
  assert.equal(peak, 32)
  assert.ok(checks.every(check => check.isCaseSensitive === false && check.requireCapturing === false))
  assert.equal(applied.size, 200)
  assert.equal(calls.length, 1)
  assert.equal(new Set([...applied.values()].flatMap(rule => rule.condition.requestDomains ?? [])).size, 160)
  await manager.setEnabled(false)
  await manager.setEnabled(true)
  assert.equal(checks.length, 82)
})

test('new stored intent invalidates an old failed status before a delayed event arrives', async () => {
  const { manager, data, settings, fail } = fixture({ protectionEnabled: true, domainLists: stored('first.test') })
  await manager.initialize()
  fail.update = true
  await manager.setDomainLists(lists('denied-by-api.test'))
  const failed = await settings.getSettings({ includeProtectionIntent: true })
  assert.equal((await manager.getStatusForInspection(failed.protectionIntent)).state, 'updateFailed')
  fail.update = false
  data.domainLists = stored('after-failure.test')
  const fresh = await settings.getSettings({ includeProtectionIntent: true })
  assert.equal((await manager.getStatusForInspection(fresh.protectionIntent)).state, 'updating')
  assert.equal((await manager.getStatus()).state, 'active')
  assert.equal((await manager.settingsChanged()).state, 'active')
})

test('an inspection uses a completed follow-up only when its stored snapshot matches', async () => {
  const { manager, settings, counts } = fixture()
  await manager.setDomainLists(lists('first.test'))
  await manager.setEnabled(true)
  const before = await settings.getSettings({ includeProtectionIntent: true })
  await manager.setDomainLists(lists('second.test'))
  const fresh = await settings.getSettings({ includeProtectionIntent: true })
  const readsBefore = counts.ruleGet
  const stale = await manager.getStatusForInspection(before.protectionIntent)
  assert.equal(stale.state, 'updating')
  await manager.getStatus()
  assert.equal((await manager.getStatusForInspection(fresh.protectionIntent)).state, 'active')
  assert.equal(counts.ruleGet, readsBefore + 2)
})

test('an enabled legacy profile records its observed lists before an update, then detects loss', async () => {
  const first = compileProtectionRules(['first.test'])
  const { manager, data, start, fail, applied } = fixture({
    protectionEnabled: true, domainLists: stored('first.test')
  }, first)
  fail.beforeWrite = () => { delete data.domainLists }
  assert.equal((await manager.initialize()).state, 'needsRepair')
  assert.equal(data.protectionAwaitingLists, false)
  assert.deepEqual([...applied.values()], first)
  assert.equal((await start().refresh()).state, 'needsRepair')
})

test('a list seen while disabled is still required on the next activation', async () => {
  const { manager, data } = fixture({ protectionEnabled: false })
  await manager.initialize()
  data.domainLists = stored('external.test')
  assert.equal((await manager.settingsChanged()).state, 'disabled')
  assert.equal(data.protectionAwaitingLists, false)
  delete data.domainLists
  assert.equal((await manager.setEnabled(true)).state, 'needsRepair')
})

test('explicit disable still removes protection if legacy list migration cannot be recorded', async () => {
  const first = compileProtectionRules(['first.test'])
  const { manager, data, fail, applied } = fixture({
    protectionEnabled: true, domainLists: stored('first.test')
  }, first)
  fail.beforeWrite = values => { fail.write = Object.hasOwn(values, 'protectionAwaitingLists') }
  assert.equal((await manager.setEnabled(false)).state, 'disabled')
  assert.equal(data.protectionEnabled, false)
  assert.deepEqual(data.domainLists, stored('first.test'))
  assert.equal(applied.size, 0)
})
