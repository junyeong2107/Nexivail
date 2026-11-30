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
    async getHostSignals() { return false },
    async getDomainLists() { return domainLists }
  }
  assert.deepEqual(await inspectActiveTab(tabs, settings), {
    result: { status: 'ok', hostname: '127.0.0.1', scheme: 'http', signals: ['http'] },
    risk: { status: 'ok', hostname: '127.0.0.1', score: 0, evidence: [], listMatch: null },
    showHostSignals: false,
    domainLists
  })
  assert.equal((await inspectActiveTab({ async query() { return [] } }, settings)).result.status, 'unavailable')
  assert.equal((await inspectActiveTab({ async query() { return [{}] } }, settings)).result.status, 'unavailable')
})

test('browser API failures reach the worker without embedding input in the result', async () => {
  const error = new Error('API unavailable')
  await assert.rejects(inspectActiveTab({ async query() { throw error } }, {
    async getHostSignals() { return true },
    async getDomainLists() { return { blockedDomains: [], exceptionDomains: [] } }
  }), error)
  const store = createSettingsStore({
    async get() { throw error },
    async set() { throw error }
  })
  await assert.rejects(store.getHostSignals(), error)
  await assert.rejects(store.setHostSignals(true), error)
})
