import { knownRiskDomains as bundledRiskDomains } from '../rules/domain-catalog.mjs'
import { isLocalIp, normalizeWebUrl } from './domain-validator.mjs'
import { hasMixedLookalikeScripts } from './idn.mjs'
import { findPhishingContext } from './phishing-detector.mjs'

export function assessUrlRisk(rawUrl, policy = {}) {
  return assessNormalizedRisk(normalizeWebUrl(rawUrl), policy)
}

export function assessNormalizedRisk(parsed, policy) {
  if (parsed.status !== 'ok') return { status: parsed.status }

  const { hostname, url, isIp } = parsed
  const { labels, authContext, deceptiveHost, imitation } = findPhishingContext(parsed)
  const evidence = []
  if (url.username || url.password) evidence.push({ code: 'urlUserInfo', points: 20 })
  if (isIp && !isLocalIp(hostname)) evidence.push({ code: 'publicIpHost', points: 15 })
  if (imitation) {
    evidence.push({ code: 'brandImitation', points: 45, ...imitation })
  } else if (labels.some(hasMixedLookalikeScripts)) {
    // 같은 유사 문자 신호를 브랜드 사칭 점수와 중복 계산하지 않는다.
    evidence.push({ code: 'mixedScripts', points: 12 })
  }
  if (deceptiveHost) evidence.push({ code: 'deceptiveHost', points: 10 })
  if (authContext && evidence.some(item => item.code !== 'deceptiveHost')) {
    evidence.push({ code: 'authContext', points: 15 })
  }

  // 호스트 전체를 비교해 하위 도메인이나 문자열 접미사로 정책이 확대되지 않게 한다.
  const lists = [
    ['exception', policy.exceptionDomains],
    ['userBlocked', policy.blockedDomains],
    ['knownRisk', policy.knownRiskDomains ?? bundledRiskDomains]
  ]
  const match = lists.find(([, domains]) => Array.isArray(domains) && domains.includes(hostname))
  const listMatch = match ? { type: match[0], hostname } : null
  const score = evidence.reduce((sum, item) => sum + item.points, 0)

  return { status: 'ok', hostname, score, evidence, listMatch }
}
