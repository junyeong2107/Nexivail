import { normalizeWebUrl } from '../core/domain-validator.mjs'
import { assessNormalizedRisk } from '../core/risk-engine.mjs'
import { describeUrl } from '../core/url-analyzer.mjs'

export async function inspectActiveTab(tabs, settings) {
  const [showHostSignals, domainLists] = await Promise.all([
    settings.getHostSignals(),
    settings.getDomainLists()
  ])
  // URL 접근은 사용자가 팝업을 열 때 부여한 activeTab 권한에 의존한다.
  const [tab] = await tabs.query({ active: true, lastFocusedWindow: true })
  const parsed = normalizeWebUrl(tab?.url)
  return {
    result: describeUrl(parsed, showHostSignals),
    risk: assessNormalizedRisk(parsed, domainLists),
    showHostSignals,
    domainLists
  }
}
