import { analyzeUrl } from '../core/url-analyzer.mjs'

export async function inspectActiveTab(tabs, settings) {
  const showHostSignals = await settings.getHostSignals()
  // URL 접근은 사용자가 팝업을 열 때 부여한 activeTab 권한에 의존한다.
  const [tab] = await tabs.query({ active: true, lastFocusedWindow: true })
  return { result: analyzeUrl(tab?.url, showHostSignals), showHostSignals }
}
