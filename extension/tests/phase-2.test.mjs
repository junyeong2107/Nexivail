import assert from 'node:assert/strict'
import test from 'node:test'
import { getDomainBoundary } from '../src/core/domain-boundary.mjs'
import { assessUrlRisk } from '../src/core/risk-engine.mjs'
import { createSettingsStore } from '../src/storage/settings.mjs'

const codes = result => result.evidence.map(item => item.code)

test('PSL resolves country, private, wildcard, exception and unknown suffix boundaries', () => {
  assert.deepEqual(getDomainBoundary('login.bank.co.uk'), {
    publicSuffix: 'co.uk', registrableDomain: 'bank.co.uk', subdomainDepth: 1
  })
  assert.equal(getDomainBoundary('assets.tenant.github.io').registrableDomain, 'tenant.github.io')
  assert.equal(getDomainBoundary('a.b.ck').registrableDomain, 'a.b.ck')
  assert.equal(getDomainBoundary('a.www.ck').registrableDomain, 'www.ck')
  assert.deepEqual(getDomainBoundary('co.uk'), { publicSuffix: 'co.uk', registrableDomain: null, subdomainDepth: 0 })
  assert.equal(getDomainBoundary('internal.example.test'), null)
  const idnHost = new URL('https://sub.demo.公司.cn').hostname
  assert.equal(getDomainBoundary(idnHost).registrableDomain, idnHost.slice(4))
})

test('PSL selects the same boundaries with a deeply nested hostname', () => {
  const prefix = 'a.'.repeat(110)
  for (const [domain, publicSuffix] of [['tenant.github.io', 'github.io'], ['a.b.ck', 'b.ck'], ['www.ck', 'ck']]) {
    assert.deepEqual(getDomainBoundary(prefix + domain), {
      publicSuffix, registrableDomain: domain, subdomainDepth: 110
    })
  }
  assert.equal(getDomainBoundary(prefix + 'example.test'), null)
})

test('normal country and protected subdomains do not get brand points', () => {
  for (const url of ['https://accounts.google.co.kr/signin', 'https://accounts.google.co.uk/signin',
    'https://obank.kbstar.co.kr/login', 'https://docs.github.com/authenticate',
    'https://docs.github.io/billing', 'https://github.io/billing']) {
    assert.equal(assessUrlRisk(url).score, 0, url)
  }
})

test('a weaker path impersonation cannot mask stronger host evidence from another brand', () => {
  const risk = assessUrlRisk('https://paypal.com.example.test/google.com/login')
  assert.deepEqual(risk.evidence.find(item => item.code === 'brandImitation'), {
    code: 'brandImitation', points: 45, brand: 'PayPal', reason: 'embedded'
  })
  assert.equal(risk.level, 'high')
})

test('brand edit distance uses the registrable label and requires corroboration', () => {
  // 문자열만 검사하고 어떤 호스트에도 접속하지 않는다.
  for (const label of ['kbsta', 'kbstarr', 'kbstrr']) {
    const risk = assessUrlRisk(`https://${label}.co.uk/account/recovery`)
    assert.ok(risk.evidence.some(item => item.reason === 'typo' && item.brand === 'KB Kookmin Bank'), label)
    assert.ok(!codes(risk).includes('authContext'), label)
    assert.equal(assessUrlRisk(`https://${label}.co.uk/about`).score, 0, label)
  }
  assert.equal(assessUrlRisk('https://kbstarr.example.com/recovery').score, 0)
  assert.equal(assessUrlRisk('https://kbzzz.co.uk/recovery').score, 0)
})

test('host-like path, payment and recovery cues are corroborated and details stay private', () => {
  const risk = assessUrlRisk('https://shop.example.test/paypal.com/payment?secret=PRIVATE#fragment-PRIVATE')
  assert.ok(risk.evidence.some(item => item.reason === 'path' && item.brand === 'PayPal'))
  assert.equal(risk.level, 'caution')
  assert.equal(assessUrlRisk('https://shop.example.test/paypal.com/about').score, 0)
  assert.equal(assessUrlRisk('https://shop.example.test/payment/recovery').score, 0)
  assert.doesNotMatch(JSON.stringify(risk), /PRIVATE|\/payment/)
})

test('URL structure checks cover long URLs, encoding, punctuation, depth and uncommon ports', () => {
  assert.ok(codes(assessUrlRisk('https://example.test/' + 'a'.repeat(2048))).includes('longUrl'))
  assert.ok(codes(assessUrlRisk('https://example.test/%2576erify')).includes('nestedEncoding'))
  assert.ok(codes(assessUrlRisk('https://example.test/%252576erify')).includes('nestedEncoding'))
  assert.ok(codes(assessUrlRisk('https://example.test/%2f%40')).includes('encodedDelimiters'))
  assert.ok(codes(assessUrlRisk('https://example.test/%QQ')).includes('malformedEncoding'))
  assert.ok(codes(assessUrlRisk('https://example.test/login/!:@!:@!:@')).includes('unusualPunctuation'))
  assert.ok(codes(assessUrlRisk('https://a.b.c.d.example.com/')).includes('deepSubdomains'))
  assert.ok(codes(assessUrlRisk('https://example.test:9443/')).includes('unusualPort'))
  assert.equal(assessUrlRisk('https://example.test:65536/').level, 'unavailable')
  assert.equal(assessUrlRisk('https://example.test:8443/%ED%95%9C').score, 0)
  assert.equal(assessUrlRisk('http://[::1]:9443/login').score, 0)
  assert.equal(assessUrlRisk('http://example.test:80/').score, 0)
  assert.equal(assessUrlRisk('https://example.test/?data=%2576erify#%QQ').score, 0)
})

test('truncation preserves definite encoding errors and excludes incomplete escapes at the cutoff', () => {
  const malformed = assessUrlRisk('https://example.test/%QQ' + 'x'.repeat(4100))
  assert.ok(codes(malformed).includes('malformedEncoding'))
  assert.ok(malformed.notChecked.includes('pathScanLimit'))
  const partialEscape = assessUrlRisk('https://example.test/' + 'x'.repeat(4094) + '%2Ftail')
  assert.ok(!codes(partialEscape).includes('malformedEncoding'))
  assert.ok(partialEscape.notChecked.includes('pathScanLimit'))
})

test('a long final segment still reports definite UTF-8 errors before the scan boundary', () => {
  for (const path of [
    '/%FF',
    '/%FF' + 'x'.repeat(4100),
    '/%QQ' + 'x'.repeat(4100),
    '/%E0%80%80' + 'x'.repeat(4100),
    '/%FF' + 'x'.repeat(4086) + '%E2%82%AC',
    '/' + 'x'.repeat(4090) + '%E2%41', // 알려진 %4는 UTF-8 연속 바이트가 될 수 없다.
    '/' + 'x'.repeat(4090) + '%E0%80%80',
    '/' + 'x'.repeat(4090) + '%F4%90%80%80',
    '/' + 'x'.repeat(4093) + '%80'
  ]) {
    const risk = assessUrlRisk(`https://example.test${path}`)
    assert.ok(codes(risk).includes('malformedEncoding'), path.slice(0, 16))
    assert.equal(risk.notChecked.includes('pathScanLimit'), path.length > 4096)
  }
})

test('a scan cutoff only exempts genuinely incomplete percent escapes and UTF-8 tails', () => {
  for (const [padding, tail] of [
    [4093, '%2F'], // 4096자 안에는 %2만 들어간다.
    [4093, '%C2%A2'], // %C는 유효한 UTF-8 시작 바이트로 완성될 수 있다.
    [4090, '%E0%A0%80'], // %A는 E0 뒤의 유효한 연속 바이트로 완성될 수 있다.
    [4089, '%E2%82%AC'], // UTF-8 3바이트 중 2바이트만 들어간다.
    [4091, '%F0%9F%98%80'] // UTF-8 4바이트 중 첫 바이트와 다음 이스케이프 일부만 들어간다.
  ]) {
    const risk = assessUrlRisk('https://example.test/' + 'x'.repeat(padding) + tail)
    assert.ok(risk.notChecked.includes('pathScanLimit'), tail)
    assert.ok(!codes(risk).includes('malformedEncoding'), tail)
  }
  assert.ok(codes(assessUrlRisk('https://example.test/%E2%82')).includes('malformedEncoding'))
  const beyondLimit = assessUrlRisk('https://example.test/' + 'x'.repeat(4095) + '%FF')
  assert.ok(beyondLimit.notChecked.includes('pathScanLimit'))
  assert.ok(!codes(beyondLimit).includes('malformedEncoding'))
})

test('overlapping host, encoding and authentication evidence only contributes once per group', () => {
  const risk = assessUrlRisk('https://secure-paypal-login.b.c.d.example.com/%2576erify/%QQ')
  assert.ok(codes(risk).includes('deceptiveHost'))
  assert.ok(!codes(risk).includes('deepSubdomains'))
  assert.ok(!codes(risk).includes('authContext'))
  assert.equal(risk.evidence.filter(item => /Encoding|Delimiters/.test(item.code)).length, 1)
  assert.equal(new Set(codes(risk)).size, risk.evidence.length)
  assert.equal(risk.score, risk.evidence.reduce((total, item) => total + item.points, 0))
})

test('result distinguishes levels, successful scope and unavailable checks', () => {
  assert.equal(assessUrlRisk('https://example.com').level, 'none')
  assert.equal(assessUrlRisk('https://example.com:9443').level, 'low')
  assert.equal(assessUrlRisk('https://demo@example.com').level, 'caution')
  assert.equal(assessUrlRisk('https://google.com.example.test/login').level, 'high')
  const unsupported = assessUrlRisk('chrome://settings')
  assert.equal(unsupported.completed, false)
  assert.equal(unsupported.level, 'unavailable')
  assert.equal(unsupported.score, null)
  assert.ok(unsupported.notChecked.includes('urlSignals'))
  const checked = assessUrlRisk('https://example.test/' + 'x'.repeat(4200))
  assert.equal(checked.completed, true)
  for (const item of ['knownRiskDomains', 'domainBoundary', 'pathScanLimit', 'pageContent']) {
    assert.ok(checked.notChecked.includes(item), item)
  }
  assert.equal(checked.knownListStatus, 'notConfigured')
})

test('list validation reports unavailable input and keeps valid exact matches', async () => {
  const storage = createSettingsStore({
    async get() {
      return { domainLists: { blockedDomains: ['EXAMPLE.TEST.', 'invalid/path', 'example.test'], exceptionDomains: [] } }
    }
  })
  const lists = await storage.getDomainLists()
  assert.deepEqual(lists.blockedDomains, ['example.test'])
  const knownRiskDomains = [' LISTED.EXAMPLE.TEST.', 'https://invalid.test', 'listed.example.test']
  const listed = assessUrlRisk('https://listed.example.test/', { ...lists, knownRiskDomains })
  assert.equal(listed.listMatch.type, 'knownRisk')
  assert.equal(listed.knownListStatus, 'partial')
  assert.ok(listed.notChecked.includes('userLists'))
  assert.equal(assessUrlRisk('https://sub.listed.example.test/', { knownRiskDomains }).listMatch, null)
  assert.equal(assessUrlRisk('https://example.test/', lists).listMatch.type, 'userBlocked')
  assert.equal(assessUrlRisk('https://example.test/', { knownRiskDomains: ['listed.example.test'] }).knownListStatus, 'noMatch')
  assert.equal(assessUrlRisk('https://listed.example.test/', { knownRiskDomains: ['listed.example.test'] }).knownListStatus, 'matched')
})
