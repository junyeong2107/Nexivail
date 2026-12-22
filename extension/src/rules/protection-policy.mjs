// 이 범위는 정확 호스트 도메인 보호 전용이다. 향후 광고·추적기 규칙은 다른 ID 범위를 쓴다.
export const PROTECTION_RULE_ID_START = 1_000_000
export const PROTECTION_RULE_ID_COUNT = 1_000_000
export const PROTECTION_RULE_PRIORITY = 10
export const MAX_REGEX_RULES = 1_000
export const MAX_DYNAMIC_RULES = 30_000

// 리소스 종류를 명시해 Chrome 기본값에서 빠지는 최상위 탐색도 포함한다.
// websocket은 Chrome의 리소스 종류이며, HTTP(S) 스킴 필터가 ws·wss는 제외한다.
export const WEB_RESOURCE_TYPES = Object.freeze([
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other'
])

export function isProtectionRuleId(id) {
  return Number.isInteger(id) && id >= PROTECTION_RULE_ID_START &&
    id < PROTECTION_RULE_ID_START + PROTECTION_RULE_ID_COUNT
}
