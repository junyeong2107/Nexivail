import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeDomainList } from '../src/core/domain-validator.mjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'
import { isProtectionRuleId } from '../src/rules/protection-policy.mjs'

const compile = (blocked, exceptions = [], known = []) =>
  compileProtectionRules(new Set(blocked), new Set(exceptions), new Set(known))

test('DNR patterns match exact HTTP(S) hosts and preserve authority boundaries', () => {
  const [rule] = compile(['example.test'])
  assert.equal(rule.action.type, 'block')
  assert.ok(rule.condition.resourceTypes.includes('main_frame'))
  assert.ok(rule.condition.resourceTypes.includes('xmlhttprequest'))
  const filter = new RegExp(rule.condition.regexFilter, 'i')
  for (const url of [
    'http://example.test/', 'https://EXAMPLE.test.:123/a',
    'https://user:p%40ss@example.test/a', 'https://example.test?demo=1'
  ]) assert.equal(filter.test(url), true, url)
  for (const url of [
    'https://sub.example.test/', 'https://example.test.other.test/',
    'https://notexample.test/', 'https://example.test@other.test/',
    'https://other.test/example.test/', 'ftp://example.test/'
  ]) assert.equal(filter.test(url), false, url)
})

test('normalization supports IDN, IPv4, IPv6 and localhost without IP prefix collisions', () => {
  const hosts = normalizeDomainList('예시.test.\r\n127.1\n[2001:0db8::1]\nlocalhost')
  const patterns = compile(hosts).map(rule => new RegExp(rule.condition.regexFilter, 'i'))
  for (const item of hosts) assert.ok(patterns.some(pattern => pattern.test('http://' + item + ':8080/')))
  for (const url of ['http://127.0.0.10/', 'http://[2001:db8::10]/', 'http://a.localhost/']) {
    assert.ok(patterns.every(pattern => !pattern.test(url)), url)
  }
})

test('exact exceptions suppress only their own protection block across both sources', () => {
  const rules = compile(['example.test', 'sub.example.test'], ['example.test'], ['example.test', 'sub.example.test'])
  assert.equal(rules.length, 1)
  const pattern = new RegExp(rules[0].condition.regexFilter)
  assert.ok(pattern.test('https://sub.example.test/'))
  assert.ok(!pattern.test('https://example.test/'))
  assert.equal(rules[0].action.type, 'block')
})

test('long DNS names use a restricted domain condition and an exact authority shape', () => {
  const label = 'a'.repeat(63)
  const host = [label, label, label, 'b'.repeat(56), 'test'].join('.')
  assert.equal(host.length, 253)
  const [rule] = compile([host])
  assert.deepEqual(rule.condition.requestDomains, [host])
  const filter = new RegExp(rule.condition.regexFilter, 'i')
  assert.ok(filter.test('https://' + host + '.:8080/'))
  assert.ok(!filter.test('https://sub.' + host + '/'))
  assert.ok(!filter.test('https://' + host + '..:8080/'))
})

test('IDs are deterministic, scoped and collision-free across unordered duplicate sources', () => {
  const a = 'collision-pi1w29.example.test'
  const b = 'collision-1ka8hn9.example.test'
  assert.equal(compile([a])[0].id, compile([b])[0].id)
  const combined = compile([a, b], [], [a])
  assert.deepEqual(combined, compile([b, a], [], [b]))
  assert.equal(new Set(combined.map(rule => rule.id)).size, 2)
  assert.ok(combined.every(rule => isProtectionRuleId(rule.id)))
  assert.deepEqual(compile([a, b, 'extra.test']).filter(rule => combined.some(item => item.id === rule.id)), combined)
})
