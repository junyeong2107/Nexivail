import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuleManager } from '../src/background/rule-manager.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'

const lists = (host, exception = '') => ({ blockedDomains: host, exceptionDomains: exception })
const stored = (host, exceptions = []) => ({ blockedDomains: [host], exceptionDomains: exceptions })
const foreign = { id: 23, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^https://foreign\\.test/' } }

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
      return structuredClone(Object.fromEntries([keys].flat().filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])))
    },
    async set(values) {
      fail.beforeWrite?.()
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
  assert.deepEqual(data.domainLists, { blockedDomains: [], exceptionDomains: [] })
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
  const { manager, calls, counts, fail } = fixture({ protectionEnabled: true, domainLists: stored('first.test') })
  await manager.initialize()
  await manager.initialize()
  assert.deepEqual(counts, { storageGet: 1, ruleGet: 1 })
  fail.afterWrite = () => { void manager.settingsChanged() }
  await manager.setDomainLists(lists('second.test'))
  assert.equal((await manager.getStatus()).state, 'active')
  assert.deepEqual(counts, { storageGet: 2, ruleGet: 2 })
  assert.equal(calls.length, 2)
  await manager.setDomainLists(lists('second.test'))
  await manager.settingsChanged()
  assert.deepEqual(counts, { storageGet: 4, ruleGet: 2 })
  await manager.refresh()
  assert.deepEqual(counts, { storageGet: 5, ruleGet: 3 })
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
