import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectActiveTab } from '../src/background/inspection.mjs'
import { MAX_DOMAIN_LIST_LENGTH, normalizeDomainEntries, normalizeDomainList, normalizeWebUrl } from '../src/core/domain-validator.mjs'
import { assessUrlRisk } from '../src/core/risk-engine.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'

test('normalizes canonical hosts without accepting malformed web authorities', () => {
  assert.equal(normalizeWebUrl(' HTTPS://SHOP.Example.Test.:443/path ').hostname, 'shop.example.test')
  for (const raw of ['https:/example.test', 'https://example..test', 'https://-bad.test', 'https://exa\nmple.test', 'https://example.test\\@other.test/']) {
    assert.equal(normalizeWebUrl(raw).status, 'invalid')
  }
  assert.equal(normalizeWebUrl('file:///demo').status, 'unsupported')
})

test('normal traffic and HTTPS alone contribute no risk points', () => {
  for (const url of [
    'https://support.example.test/signin',
    'http://support.example.test/signin',
    'https://한글.example.test/',
    'https://日本語.example.test/',
    'https://раура.example.test/',
    'http://localhost/login',
    'http://127.0.0.1/login',
    'http://[::1]/login',
    'http://[::ffff:127.0.0.1]/login',
    'http://192.168.1.1/login',
    'https://accounts.google.com/signin',
    'https://paypal.example.test/about?return=/login'
  ]) assert.equal(assessUrlRisk(url).score, 0, url)
})

test('brand matching checks host boundaries and supports Unicode confusables', () => {
  for (const [url, brand, reason] of [
    ['https://google.com.example.test/signin', 'Google', 'embedded'],
    ['https://secure-paypal.example.test/verify', 'PayPal', 'auth'],
    ['https://раураl.example.test/', 'PayPal', 'unicode'],
    ['https://xn--l-7sba6dbr.example.test/', 'PayPal', 'unicode']
  ]) {
    const risk = assessUrlRisk(url)
    assert.deepEqual(risk.evidence.find(item => item.code === 'brandImitation'), {
      code: 'brandImitation', points: 45, brand, reason
    }, url)
    assert.ok(!risk.evidence.some(item => item.code === 'mixedScripts'), url)
  }
  assert.ok(assessUrlRisk('https://paypa1.example.test/login').evidence.some(item => item.code === 'brandImitation'))
  assert.equal(assessUrlRisk('https://paypa1.example.test/about').score, 0)
  assert.ok(assessUrlRisk('https://aрi.example.test/').evidence.some(item => item.code === 'mixedScripts'))
})

test('combines explicit evidence with a corroborated authentication path and excludes secrets', () => {
  const raw = 'https://sample:private-value@203.0.113.10/%76erify?token=private-query#private-hash'
  const risk = assessUrlRisk(raw)
  assert.deepEqual(risk.evidence.map(item => item.code), ['urlUserInfo', 'publicIpHost', 'authContext'])
  assert.equal(risk.score, risk.evidence.reduce((sum, item) => sum + item.points, 0))
  assert.doesNotMatch(JSON.stringify(risk), /private-|token=|%76erify/)
  assert.ok(assessUrlRisk('https://secure-account-login.a.b.c.example.test/').evidence.some(item => item.code === 'deceptiveHost'))
  assert.equal(assessUrlRisk('http://[2001:db8::1]/').score, 15)
})

test('domain lists normalize host input and reject URL components, wildcards and single-label names except localhost', () => {
  assert.deepEqual(normalizeDomainList('EXAMPLE.TEST.\n한글.example.test\nexample.test\n[::1]'), [
    'example.test', new URL('https://한글.example.test').hostname, '[::1]'
  ])
  for (const entry of ['https://example.test', 'user@example.test', 'example.test:443', '*.example.test', 'example.test/demo', 'example.test?secret=demo', 'com']) {
    assert.throws(() => normalizeDomainList(entry), TypeError)
  }
})

test('accepts 200 maximum-length DNS hosts with a trailing dot and CRLF separators', () => {
  const chunk = 'a'.repeat(63)
  const names = Array.from({ length: 200 }, (_, i) =>
    `${chunk}.${chunk}.${chunk}.${'b'.repeat(58)}${String(i).padStart(3, '0')}`)
  assert.ok(names.every(host => host.length === 253))
  assert.deepEqual(normalizeDomainList(names.map(host => `${host}.`).join('\r\n')), names)
  assert.throws(() => normalizeDomainList(Array(201).fill('example.test').join('\n')), TypeError)
  assert.equal(normalizeWebUrl(`https://${'a'.repeat(64)}.test/`).status, 'invalid')
})

test('sparse maximum-length lists keep trim, line separator and error precedence behavior', () => {
  const entries = '\u00a0ExAmple.TEST. \t\r[::1]\r\n\u3000localhost \ufeff\n'
  const sparse = '\n'.repeat(MAX_DOMAIN_LIST_LENGTH - entries.length) + entries
  assert.deepEqual(normalizeDomainList(sparse), ['example.test', '[::1]', 'localhost'])
  assert.throws(() => normalizeDomainList(sparse + '\n'), { message: 'Invalid domain list' })
  const tooMany = 'invalid/path\r' + Array(200).fill('valid.example.test').join('\n')
  assert.throws(() => normalizeDomainList(tooMany), { message: 'Too many domains' })
  const idn = 'valid' + '\u00ad'.repeat(300) + '.example.test'
  const stored = normalizeDomainEntries(['x'.repeat(500_000), idn, 'x'.repeat(20_000) + '.test'])
  assert.deepEqual([...stored.domains], ['valid.example.test'])
  assert.equal(stored.status, 'partial')
})

test('URL backslash validation stops at the first query or fragment delimiter', () => {
  assert.equal(normalizeWebUrl('https://example.test/one\\two?ok#hash').status, 'invalid')
  assert.equal(normalizeWebUrl('https://example.test/one?q=\\two#hash').status, 'ok')
  assert.equal(normalizeWebUrl('https://example.test/one#hash\\two?query').status, 'ok')
  const longPath = assessUrlRisk('https://example.test/' + 'x'.repeat(200_000) + '?q=\\example')
  assert.ok(longPath.notChecked.includes('pathScanLimit'))
  assert.equal(longPath.evidence.some(({ code }) => code === 'malformedEncoding'), false)
})

test('exact list matching has explicit precedence and leaves weighted evidence intact', () => {
  const url = 'https://demo@blocked.example.test/'
  const policies = {
    blockedDomains: ['blocked.example.test'],
    exceptionDomains: ['blocked.example.test'],
    knownRiskDomains: ['blocked.example.test', 'listed.example.test']
  }
  assert.deepEqual(assessUrlRisk(url, policies).listMatch, { type: 'exception', hostname: 'blocked.example.test' })
  const blocked = assessUrlRisk(url, { ...policies, exceptionDomains: [] })
  assert.equal(blocked.listMatch.type, 'userBlocked')
  assert.equal(blocked.score, assessUrlRisk(url, policies).score)
  assert.equal(assessUrlRisk('https://listed.example.test/', policies).listMatch.type, 'knownRisk')
  assert.equal(assessUrlRisk('https://sub.listed.example.test/', policies).listMatch, null)
  assert.equal(assessUrlRisk('https://listed.example.test.other.test/', policies).listMatch, null)
  assert.equal(assessUrlRisk('https://listed.example.test/').listMatch, null)
})

test('storage validates both lists before writing and keeps previous settings on failure', async () => {
  const data = { showHostSignals: false }
  const storage = createSettingsStore({
    async get(keys) { return Object.fromEntries([keys].flat().map(key => [key, data[key]])) },
    async set(values) { Object.assign(data, values) }
  })
  assert.deepEqual(await storage.getDomainLists(), { blockedDomains: [], exceptionDomains: [] })
  await storage.setDomainLists({ blockedDomains: 'ONE.EXAMPLE.TEST.', exceptionDomains: '' })
  await assert.rejects(storage.setDomainLists({ blockedDomains: 'two.example.test', exceptionDomains: 'invalid/path' }), TypeError)
  assert.deepEqual(await storage.getDomainLists(), { blockedDomains: ['one.example.test'], exceptionDomains: [] })
  const response = await inspectActiveTab({ async query() { return [{ url: 'https://one.example.test/' }] } }, storage)
  assert.equal(response.risk.listMatch.type, 'userBlocked')
  assert.equal(response.showHostSignals, false)
})
