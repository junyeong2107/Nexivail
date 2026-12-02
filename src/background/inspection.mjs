import { normalizeWebUrl } from '../core/domain-validator.mjs'
import { assessNormalizedRisk } from '../core/risk-engine.mjs'
import { describeUrl } from '../core/url-analyzer.mjs'

export async function inspectActiveTab(tabs, settings, { includeDomainLists = true, resolveProtection, resolveFiltering } = {}) {
  // URL 접근은 사용자가 팝업을 열 때 부여한 activeTab 권한에 의존한다.
  // 설정을 기다리기 전에 활성 탭을 조회해 탭 전환의 영향을 줄인다.
  const [[tab], { showHostSignals, domainLists, verifiedLists, protectionIntent, filteringIntent }] = await Promise.all([
    tabs.query({ active: true, lastFocusedWindow: true }),
    settings.getSettings({
      includeProtectionIntent: Boolean(resolveProtection),
      ...(resolveFiltering ? { includeFilteringIntent: true } : {})
    })
  ])
  // 탐색 중에는 이전 페이지의 점수를 새 페이지의 결과처럼 표시하지 않는다.
  const isNavigating = tab?.pendingUrl && tab.pendingUrl !== tab.url
  const parsed = normalizeWebUrl(isNavigating ? undefined : tab?.url)
  // 재검사에도 최신 목록의 검사 결과와 손상 상태를 전달한다.
  const listStatus = domainLists.userListsPartial
    ? { userListsPartial: true, userListIssues: domainLists.userListIssues }
    : {}
  return {
    result: describeUrl(parsed, showHostSignals),
    risk: assessNormalizedRisk(parsed, domainLists, verifiedLists),
    showHostSignals,
    domainLists: includeDomainLists ? domainLists : listStatus,
    ...(resolveFiltering ? { filtering: await resolveFiltering(filteringIntent) } : {}),
    ...(resolveProtection ? { protection: await resolveProtection(protectionIntent) } : {})
  }
}
