import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { domainToASCII, domainToUnicode } from 'node:url'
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
  assert.deepEqual(manifest.permissions, ['activeTab', 'storage'])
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
    ...Array.from(popup.matchAll(/data-i18n="([^"]+)"/g), match => match[1])
  ]) {
    assert.ok(en[key]?.message && ko[key]?.message, key)
    assert.deepEqual(en[key].placeholders, ko[key].placeholders, key)
  }
})
