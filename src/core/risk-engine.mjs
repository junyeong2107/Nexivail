import { knownRiskDomains as bundledRiskDomains } from '../rules/domain-catalog.mjs'
import { AUTH_CORROBORATION, EVIDENCE_POINTS, getRiskLevel, INDEPENDENT_BRAND_REASONS } from '../rules/risk-policy.mjs'
import { getDomainBoundary } from './domain-boundary.mjs'
import { isLocalIp, MAX_LIST_ENTRIES, normalizeDomainEntries, normalizeWebUrl } from './domain-validator.mjs'
import { hasMixedLookalikeScripts } from './idn.mjs'
import { findPhishingContext } from './phishing-detector.mjs'
import { inspectUrlStructure } from './url-structure.mjs'

function inspectLists(hostname, policy, verifiedLists) {
  const exceptions = verifiedLists?.exceptions ?? normalizeDomainEntries(policy.exceptionDomains, MAX_LIST_ENTRIES)
  const blocked = verifiedLists?.blocked ?? normalizeDomainEntries(policy.blockedDomains, MAX_LIST_ENTRIES)
  const known = normalizeDomainEntries(policy.knownRiskDomains === undefined ? bundledRiskDomains : policy.knownRiskDomains)
  const knownMatch = known.domains.has(hostname)
  // 호스트 전체를 비교해 하위 도메인이나 문자열 접미사로 정책이 확대되지 않게 한다.
  const type = exceptions.domains.has(hostname) ? 'exception'
    : blocked.domains.has(hostname) ? 'userBlocked'
    : knownMatch ? 'knownRisk' : null
  return {
    listMatch: type ? { type, hostname } : null,
    knownListStatus: known.partial ? 'partial'
      : !known.domains.size ? 'notConfigured'
      : knownMatch ? 'matched' : 'noMatch',
    userListsPartial: Boolean(policy.userListsPartial || exceptions.partial || blocked.partial)
  }
}

export function assessUrlRisk(rawUrl, policy = {}) {
  return assessNormalizedRisk(normalizeWebUrl(rawUrl), policy)
}

export function assessNormalizedRisk(parsed, policy = {}, verifiedLists) {
  if (parsed.status !== 'ok') {
    return {
      status: parsed.status, completed: false, score: null, level: 'unavailable',
      evidence: [], listMatch: null, knownListStatus: 'notChecked', registrableDomain: null,
      notChecked: ['urlSignals', 'domainBoundary', 'userLists', 'knownRiskDomains', 'pageContent']
    }
  }

  const { hostname, url, isIp } = parsed
  const boundary = isIp ? null : getDomainBoundary(hostname)
  const structure = inspectUrlStructure(parsed)
  const { labels, authContext, deceptiveHost, deepSubdomains, unusualPunctuation, imitation } =
    findPhishingContext(parsed, boundary, structure)
  const evidence = []
  const addEvidence = code => evidence.push({ code, points: EVIDENCE_POINTS[code] })
  if (url.username || url.password) addEvidence('urlUserInfo')
  if (isIp && !isLocalIp(hostname)) addEvidence('publicIpHost')
  if (imitation) {
    evidence.push({ code: 'brandImitation', ...imitation })
  } else if (labels.some(hasMixedLookalikeScripts)) {
    // 같은 유사 문자 신호를 브랜드 사칭 점수와 중복 계산하지 않는다.
    addEvidence('mixedScripts')
  }
  if (authContext && evidence.some(({ code, reason }) =>
    AUTH_CORROBORATION.includes(code) ||
    (code === 'brandImitation' && INDEPENDENT_BRAND_REASONS.includes(reason)))) {
    // 인증 문맥을 전제로 한 브랜드 신호에는 같은 문맥을 한 번 더 더하지 않는다.
    addEvidence('authContext')
  }
  // 서로 겹치는 호스트 구조 신호와 인코딩 신호는 그룹당 하나만 집계한다.
  if (deceptiveHost) addEvidence('deceptiveHost')
  else if (deepSubdomains) addEvidence('deepSubdomains')
  else if (unusualPunctuation) addEvidence('unusualPunctuation')
  if (structure.encoding) addEvidence(structure.encoding)
  if (structure.longUrl) addEvidence('longUrl')
  if (structure.unusualPort) addEvidence('unusualPort')

  const score = evidence.reduce((sum, item) => sum + item.points, 0)
  const level = getRiskLevel(score)
  const { listMatch, knownListStatus, userListsPartial } = inspectLists(hostname, policy, verifiedLists)
  const notChecked = ['pageContent']
  if (!boundary?.registrableDomain && !isIp) notChecked.push('domainBoundary')
  if (structure.pathLimited) notChecked.push('pathScanLimit')
  if (userListsPartial) notChecked.push('userLists')
  if (knownListStatus === 'notConfigured' || knownListStatus === 'partial') {
    notChecked.push('knownRiskDomains')
  }

  return {
    status: 'ok', completed: true, hostname, registrableDomain: boundary?.registrableDomain ?? null,
    score, level, evidence, listMatch, knownListStatus, notChecked
  }
}
