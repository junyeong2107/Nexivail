import { normalizeWebUrl } from '../core/domain-validator.mjs'
import { assessNormalizedRisk } from '../core/risk-engine.mjs'
import { describeUrl } from '../core/url-analyzer.mjs'

export async function inspectActiveTab(tabs, settings) {
  // URL 접근은 사용자가 팝업을 열 때 부여한 activeTab 권한에 의존한다.
  // 설정을 기다리기 전에 활성 탭을 조회해 탭 전환의 영향을 줄인다.
  const [[tab], showHostSignals, domainLists] = await Promise.all([
    tabs.query({ active: true, lastFocusedWindow: true }),
    settings.getHostSignals(),
    settings.getDomainLists()
  ])
  // 탐색 중에는 이전 페이지의 점수를 새 페이지의 결과처럼 표시하지 않는다.
  const isNavigating = tab?.pendingUrl && tab.pendingUrl !== tab.url
  const parsed = normalizeWebUrl(isNavigating ? undefined : tab?.url)
  return {
    result: describeUrl(parsed, showHostSignals),
    risk: assessNormalizedRisk(parsed, domainLists),
    showHostSignals,
    domainLists
  }
}
