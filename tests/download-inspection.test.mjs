import test from 'node:test'
import assert from 'node:assert/strict'
import { createDownloadInspection, DOWNLOAD_ENABLED_KEY } from '../src/background/download-inspection.mjs'

const now = Date.parse('2026-12-05T01:00:00.000Z')
const item = {
  filename: 'C:\\Private\\UniqueName.txt', mime: 'text/plain', incognito: false,
  url: 'https://files.example.test/UniqueUrl?token=PrivateQuery',
  finalUrl: 'https://files.example.test/UniqueUrl', danger: 'safe', state: 'complete',
  startTime: new Date(now - 1000).toISOString()
}

function fixture() {
  const state = { enabled: false, granted: false, searches: [], writes: [], results: [item] }
  const inspection = createDownloadInspection({
    storage: {
      get: async () => ({ [DOWNLOAD_ENABLED_KEY]: state.enabled }),
      set: async data => { state.writes.push(data); state.enabled = data[DOWNLOAD_ENABLED_KEY] }
    },
    permissions: { contains: async () => state.granted },
    getDownloads: () => ({ search: async query => {
      state.searches.push(query)
      return state.wait ? state.wait.promise : state.results
    } }),
    clock: () => now
  })
  return { state, inspection }
}

test('status and enabling never search, and missing optional permission cannot enable', async () => {
  const { state, inspection } = fixture()
  assert.deepEqual(await inspection.status(), { enabled: false, permission: 'missing' })
  assert.equal((await inspection.inspect()).status, 'disabled')
  assert.equal((await inspection.setEnabled(true)).enabled, false)
  state.granted = true
  assert.equal((await inspection.setEnabled(true)).enabled, true)
  assert.equal(state.searches.length, 0)
  assert.deepEqual(state.writes, [{ [DOWNLOAD_ENABLED_KEY]: true }])
  state.granted = false
  assert.equal((await inspection.inspect()).status, 'permission')
  await inspection.setEnabled(false)
  assert.equal(state.searches.length, 0)
})

test('search is bounded, removes incognito and out-of-range results, and returns only codes', async () => {
  const { state, inspection } = fixture()
  state.enabled = state.granted = true
  state.results = [
    { ...item, incognito: true },
    { ...item, startTime: new Date(now - 25 * 60 * 60 * 1000).toISOString() },
    ...Array(18).fill(item)
  ]
  const result = await inspection.inspect()
  assert.deepEqual(state.searches, [{
    limit: 10, startedAfter: '2026-12-04T01:00:00.000Z', orderBy: ['-startTime']
  }])
  assert.equal(result.status, 'partial')
  assert.equal(result.items.length, 8)
  assert.deepEqual(Object.keys(result.items[0]).sort(), ['chrome', 'kind', 'level', 'partial', 'signals'])
  assert.doesNotMatch(JSON.stringify(result), /Private|Unique|example/)
  assert.equal(state.writes.length, 0)
})

test('concurrent and interrupted searches do not return stale results', async () => {
  const { state, inspection } = fixture()
  state.enabled = state.granted = true
  state.wait = Promise.withResolvers()
  const first = inspection.inspect()
  assert.equal((await inspection.inspect()).status, 'busy')
  await new Promise(resolve => setImmediate(resolve))
  state.granted = false
  inspection.invalidate()
  state.wait.resolve([item])
  assert.deepEqual(await first, { status: 'changed' })
  assert.equal(state.searches.length, 1)
  state.wait = null
  state.granted = true
  const result = await inspection.inspect({ beforeDelivery: () => inspection.setEnabled(false) })
  assert.deepEqual(result, { status: 'changed' })
})

test('empty results and API errors use distinct fixed codes', async () => {
  const { state, inspection } = fixture()
  state.enabled = state.granted = true
  state.results = []
  assert.deepEqual(await inspection.inspect(), { status: 'empty', items: [] })
  state.results = null
  assert.deepEqual(await inspection.inspect(), { status: 'failed' })
})
