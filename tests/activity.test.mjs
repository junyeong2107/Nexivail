import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { ACTIVITY_KEY, ACTIVITY_MAX_JSON_BYTES, createActivityStore } from '../src/storage/activity-store.mjs'
import { createActivityRecorder, protectionOutcome, filteringOutcome, privacyOutcome } from '../src/background/activity-manager.mjs'

const DAY = 86_400_000
const MINUTE = 60_000

function fixture() {
  let data
  let clock = Date.UTC(2026, 11, 3)
  let fail = false
  let writes = 0
  const area = {
    async get() { return { [ACTIVITY_KEY]: structuredClone(data) } },
    async set(value) {
      if (fail) throw Error('synthetic-secret')
      assert.deepEqual(Object.keys(value), [ACTIVITY_KEY])
      data = structuredClone(value[ACTIVITY_KEY])
      writes++
    }
  }
  const create = () => createActivityStore(area, () => clock)
  return { create, store: create(), advance: amount => { clock += amount }, fail: value => { fail = value },
    data: () => data, writes: () => writes, now: () => clock, replace: value => { data = value } }
}

test('activity opts in locally and stores only minute and allowlisted codes', async () => {
  const { store, data, writes, advance, now, create } = fixture()
  assert.equal((await store.view()).enabled, false)
  assert.equal(await store.begin(), null)
  assert.equal(writes(), 0)
  await store.setEnabled(true)
  advance(34_567)
  const ticket = await store.begin()
  assert.equal(await store.append(ticket, [{ type: 'privacy', outcome: 'partial' }]), true)
  const entry = { timestamp: Math.floor(now() / MINUTE) * MINUTE, type: 'privacy', outcome: 'partial' }
  assert.deepEqual(data().entries, [entry])
  assert.deepEqual((await create().view()).entries, [entry])
  await assert.rejects(store.append(ticket, [{ type: 'privacy', outcome: 'partial', url: 'synthetic-secret' }]), TypeError)
  assert.doesNotMatch(JSON.stringify(data()), /synthetic-secret/)
})

test('delete and disable/re-enable invalidate in-flight tickets without delayed events', async () => {
  const { store, create } = fixture()
  await store.setEnabled(true)
  const ticket = await store.begin()
  const event = [{ type: 'privacy', outcome: 'success' }]
  await store.append(ticket, event)
  await store.clear()
  assert.equal(await store.append(ticket, event), false)
  const next = await store.begin()
  const disabling = store.setEnabled(false)
  const delayed = store.append(next, event)
  await disabling
  assert.equal(await delayed, false)
  await store.setEnabled(true)
  assert.equal(await create().append(next, event), false)
  assert.equal((await store.view()).count, 0)
})

test('download activity accepts only its operation and outcome codes and keeps the byte ceiling', async () => {
  const { store, data, now } = fixture()
  await store.setEnabled(true)
  const ticket = await store.begin()
  assert.equal(await store.append(ticket, [{ type: 'download', outcome: 'partial' }]), true)
  assert.deepEqual(data().entries, [{
    timestamp: Math.floor(now() / MINUTE) * MINUTE, type: 'download', outcome: 'partial'
  }])
  await assert.rejects(store.append(ticket, [
    { type: 'download', outcome: 'success', kind: 'synthetic-private-type' }
  ]), TypeError)
  assert.doesNotMatch(JSON.stringify(data()), /synthetic-private-type/)
  assert.equal(ACTIVITY_MAX_JSON_BYTES, 16093)
})

test('serialized commits enforce size, count, expiry and future timestamp limits', async () => {
  const { store, data, advance } = fixture()
  await store.setEnabled(true)
  const ticket = await store.begin()
  const event = [{ type: 'filteringRefresh', outcome: 'success' }]
  for (let i = 0; i < 205; i += 5) await Promise.all(Array.from({ length: 5 }, () => store.append(ticket, event)))
  assert.equal(data().entries.length, 200)
  assert.ok(Buffer.byteLength(JSON.stringify(data())) <= 32768)
  assert.equal((await store.view()).entries.length, 20)
  advance(7 * DAY)
  assert.equal((await store.view()).count, 0)
  advance(2 * MINUTE)
  await store.append(ticket, event)
  advance(-3 * MINUTE)
  assert.equal((await store.view()).count, 0)
})

test('the validated maximum record fits the UTF-8 byte policy including the storage envelope', async () => {
  const { store, data, advance, now } = fixture()
  advance(Number.MAX_SAFE_INTEGER - now())
  await store.setEnabled(true)
  const ticket = await store.begin()
  const longest = [{ type: 'filteringRefresh', outcome: 'unverified' }]
  for (let i = 0; i < 200; i++) await store.append(ticket, longest)
  assert.equal(data().entries.length, 200)
  assert.equal(Buffer.byteLength(JSON.stringify(data())), 16092)
  assert.equal(Buffer.byteLength(JSON.stringify({ ...data(), enabled: false })), ACTIVITY_MAX_JSON_BYTES)
  assert.ok(ACTIVITY_MAX_JSON_BYTES < 32 * 1024)
})

test('corrupt entries are pruned, corrupt enablement cannot write, and failures preserve the old state', async () => {
  const { store, data, replace, fail } = fixture()
  await store.setEnabled(true)
  const ticket = await store.begin()
  await store.append(ticket, [{ type: 'privacy', outcome: 'unverified' }])
  data().entries.unshift({ timestamp: 12, type: 'privacy', outcome: 'success', url: 'x'.repeat(40000) })
  const recovered = await store.view()
  assert.equal(recovered.damaged, true)
  assert.equal(recovered.count, 1)
  replace({ ...data(), enabled: 'true' })
  assert.equal(await store.begin(), null)
  assert.equal((await store.view()).damaged, true)
  await store.setEnabled(true)
  await store.append(await store.begin(), [{ type: 'privacy', outcome: 'success' }])
  fail(true)
  await assert.rejects(store.clear())
  fail(false)
  assert.equal((await store.view()).count, 1)
})

test('activity failures cannot alter the operation result, and work before clearing cannot revive it', async () => {
  const { store, fail } = fixture()
  await store.setEnabled(true)
  const record = createActivityRecorder(store)
  const outcome = { state: 'active', url: 'synthetic-secret' }
  const report = []
  const result = await record(async observe => {
    assert.equal(typeof observe, 'function')
    observe(['domainOn'], protectionOutcome(outcome))
    fail(true)
    return outcome
  }, 'domainOn', status => report.push(status))
  assert.strictEqual(result, outcome)
  assert.deepEqual(report, ['failed'])
  fail(false)
  await record(async observe => {
    await store.clear()
    observe(['domainOn'], 'success')
  }, 'domainOn', () => assert.fail())
  assert.equal((await store.view()).count, 0)
})

test('classification distinguishes pending, unverified, partial and failed work', () => {
  assert.equal(protectionOutcome({ state: 'updating' }), 'pending')
  assert.equal(protectionOutcome({ state: 'updateFailed' }), 'failed')
  assert.equal(protectionOutcome({ state: 'unverified' }), 'unverified')
  assert.equal(filteringOutcome({ state: 'ready', exceptionsApplied: false }), 'unverified')
  assert.equal(filteringOutcome({ state: 'failed' }), 'failed')
  assert.equal(privacyOutcome({ status: 'partial' }), 'partial')
  assert.equal(privacyOutcome({ status: 'denied' }), 'failed')
})

test('bounded activity queue rejects excess jobs and continues serving later requests', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const store = createActivityStore({ get: () => promise })
  const jobs = Array.from({ length: 24 }, () => store.begin())
  await assert.rejects(store.begin(), /queue full/)
  resolve({})
  assert.deepEqual(await Promise.all(jobs), Array(24).fill(null))
  assert.equal(await store.begin(), null)
})

test('a full activity queue reserves ordered space for deletion and disabling', async () => {
  const { store, data } = fixture()
  await store.setEnabled(true)
  const old = await store.begin()
  const event = [{ type: 'privacy', outcome: 'partial' }]
  const jobs = Array.from({ length: 24 }, () => store.append(old, event))
  await assert.rejects(store.append(old, event), /queue full/)
  const deleting = store.clear()
  const disabling = store.setEnabled(false)
  await assert.rejects(store.clear(), /queue full/)
  assert.ok((await Promise.all(jobs)).every(Boolean))
  assert.equal((await deleting).count, 0)
  assert.equal((await disabling).enabled, false)
  assert.equal(await store.append(old, event), false)
  assert.deepEqual(data().entries, [])
})

test('recording admission does not delay the protection operation or report an unwritten record', async () => {
  const { promise: admitted, resolve } = Promise.withResolvers()
  const { promise: persisted, resolve: finish } = Promise.withResolvers()
  let started = false
  const notices = []
  const record = createActivityRecorder({ begin: () => admitted, append: () => persisted })
  const reading = record(async observe => {
    started = true
    observe(['domainOn'], 'success')
    return 'unchanged result'
  }, 'domainOn', status => notices.push(status))
  assert.equal(started, true)
  resolve('ticket')
  await Promise.resolve()
  assert.deepEqual(notices, [])
  finish(true)
  assert.equal(await reading, 'unchanged result')
  assert.deepEqual(notices, ['saved'])
})

test('activity classification exceptions cannot change a successful protection response', async () => {
  const notices = []
  const record = createActivityRecorder({ begin: async () => 'ticket', append: async () => assert.fail() })
  const result = await record(observe => {
    observe(['domainOn'], () => { throw Error('synthetic-secret') })
    return { state: 'active' }
  }, 'domainOn', status => notices.push(status))
  assert.deepEqual(result, { state: 'active' })
  assert.deepEqual(notices, ['failed'])
})

test('worker logs confirmed changes only, separates DNR failure, and keeps URL scans off the activity store', async t => {
  const data = {}
  const enabled = new Set()
  const id = 'nexivail-test'
  const url = `chrome-extension://${id}/popup/index.html`
  const sender = { id, url }
  let listener
  let activityReads = 0
  let updatesFail = false
  let activityFails = false
  const ignore = { addListener() {} }
  const previous = globalThis.chrome
  globalThis.chrome = {
    runtime: { id, getURL: path => `chrome-extension://${id}/${path}`, onMessage: { addListener: callback => { listener = callback } },
      onInstalled: ignore, onStartup: ignore },
    storage: { onChanged: ignore, local: {
      async get(keys) {
        if (keys === ACTIVITY_KEY) activityReads++
        return Object.fromEntries([keys].flat().filter(key => Object.hasOwn(data, key)).map(key => [key, structuredClone(data[key])]))
      },
      async set(values) {
        if (activityFails && Object.hasOwn(values, ACTIVITY_KEY)) throw Error('synthetic-secret')
        Object.assign(data, structuredClone(values))
      }
    } },
    tabs: { query: async () => [{ url: 'https://secret.example.test/?synthetic-secret' }] },
    permissions: { contains: async () => true },
    downloads: { search: async () => [{
      incognito: false, startTime: new Date(Date.now() - 1000).toISOString(),
      filename: 'synthetic-secret.txt', mime: 'text/plain',
      url: 'https://example.test/synthetic-secret', finalUrl: 'https://example.test/synthetic-secret',
      danger: 'safe', state: 'complete'
    }] },
    declarativeNetRequest: {
      getDynamicRules: async () => [],
      getEnabledRulesets: async () => [...enabled],
      updateDynamicRules: async () => {},
      async updateEnabledRulesets({ enableRulesetIds, disableRulesetIds }) {
        if (updatesFail) throw Error('synthetic-secret')
        for (const key of enableRulesetIds) enabled.add(key)
        for (const key of disableRulesetIds) enabled.delete(key)
      }
    }
  }
  t.after(() => {
    if (previous === undefined) delete globalThis.chrome
    else globalThis.chrome = previous
  })
  await import('../src/background/worker.mjs')
  const send = (type, payload) => new Promise(resolve =>
    assert.equal(listener({ type, ...payload }, sender, resolve), true))
  const value = (adBlockingEnabled, trackerBlockingEnabled = false) => ({
    value: { adBlockingEnabled, trackerBlockingEnabled, exceptions: '' }
  })

  assert.equal(listener({ type: 'clearActivity' }, { id, url: url + '#forged' }, () => assert.fail()), undefined)
  assert.deepEqual(await send('setActivityEnabled', { value: true, timestamp: 1000 }), { ok: false })
  await send('setFilteringSettings', value(true))
  assert.equal((await send('getActivity')).data.count, 0)
  await send('setActivityEnabled', { value: true })
  const beforeInspect = activityReads
  await send('inspect', { includeFiltering: true })
  assert.equal(activityReads, beforeInspect)

  await send('setFilteringSettings', value(true))
  assert.equal((await send('getActivity')).data.count, 0)
  updatesFail = true
  const failed = await send('setFilteringSettings', value(true, true))
  assert.equal(failed.data.state, 'failed')
  let entries = (await send('getActivity')).data.entries
  assert.deepEqual(entries.map(({ type, outcome }) => [type, outcome]), [['trackers', 'failed']])
  updatesFail = false
  activityFails = true
  const recovered = await send('refreshFiltering')
  assert.equal(recovered.data.state, 'ready')
  assert.equal(recovered.activity, 'failed')
  assert.doesNotMatch(JSON.stringify(recovered), /synthetic-secret/)
  activityFails = false
  await send('setDomainLists', { value: { blockedDomains: 'private.example.test', exceptionDomains: 'exempt.example.test' } })
  await send('setDomainLists', { value: { blockedDomains: 'PRIVATE.EXAMPLE.TEST.', exceptionDomains: 'exempt.example.test' } })
  entries = (await send('getActivity')).data.entries
  assert.deepEqual(entries.map(({ type, outcome }) => [type, outcome]),
    [['blockList', 'saved'], ['exceptionList', 'saved'], ['trackers', 'failed']])
  assert.doesNotMatch(JSON.stringify(data[ACTIVITY_KEY]), /example|secret|url|host/i)
  await send('setDownloadEnabled', { value: true })
  const downloads = await send('inspectDownloads')
  assert.equal(downloads.activity, 'saved')
  assert.equal(downloads.data.status, 'complete')
  assert.doesNotMatch(JSON.stringify(downloads), /example|secret|[.]txt/)
  const downloadEntries = (await send('getActivity')).data.entries.filter(entry => entry.type === 'download')
  assert.equal(downloadEntries.length, 1)
  assert.deepEqual(Object.keys(downloadEntries[0]), ['timestamp', 'type', 'outcome'])
  chrome.downloads.search = async () => { throw Error('synthetic-search-secret') }
  const downloadFailure = await send('inspectDownloads')
  assert.deepEqual(downloadFailure, { ok: true, data: { status: 'failed' }, activity: 'saved' })
  const downloadOutcomes = (await send('getActivity')).data.entries
    .filter(entry => entry.type === 'download').map(entry => entry.outcome)
  assert.deepEqual(downloadOutcomes, ['failed', 'success'])
  await send('setActivityEnabled', { value: false })
  assert.equal((await send('getActivity')).data.count, 0)
  assert.equal((await send('getFilteringStatus')).data.state, 'ready')
})

test('activity messages have the same translated keys in English and Korean', () => {
  const read = locale => JSON.parse(readFileSync(new URL(`../src/_locales/${locale}/messages.json`, import.meta.url), 'utf8'))
  const en = read('en')
  const ko = read('ko')
  const keys = Object.keys(en).filter(key => key.startsWith('activity'))
  assert.deepEqual(keys.sort(), Object.keys(ko).filter(key => key.startsWith('activity')).sort())
  assert.ok(keys.length >= 28 && keys.every(key => en[key].message && ko[key].message))
})
