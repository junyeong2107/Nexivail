// 기존 점수와 기준을 한곳에 유지한다. 목록 일치는 규칙 점수와 별도로 표시한다.
export const EVIDENCE_POINTS = Object.freeze({
  urlUserInfo: 20, publicIpHost: 15, mixedScripts: 12, authContext: 15,
  deceptiveHost: 10, deepSubdomains: 5, unusualPunctuation: 5, longUrl: 5, unusualPort: 8,
  nestedEncoding: 10, malformedEncoding: 6, encodedDelimiters: 6
})

export const BRAND_RULE_POINTS = Object.freeze({ embedded: 45, unicode: 45, auth: 45, typo: 30, path: 25 })
export const BRAND_RULE_ORDER = Object.freeze(Object.keys(BRAND_RULE_POINTS))
export const AUTH_CORROBORATION = Object.freeze(['urlUserInfo', 'publicIpHost', 'mixedScripts'])
export const INDEPENDENT_BRAND_REASONS = Object.freeze(['embedded', 'unicode'])

export function getRiskLevel(score) {
  return score >= 60 ? 'high' : score >= 20 ? 'caution' : score > 0 ? 'low' : 'none'
}
