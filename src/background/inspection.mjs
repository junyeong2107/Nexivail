import { normalizeWebUrl } from '../core/domain-validator.mjs'
import { assessNormalizedRisk } from '../core/risk-engine.mjs'
import { describeUrl } from '../core/url-analyzer.mjs'

const active = { active: true, lastFocusedWindow: true }
const navigating = tab => tab?.pendingUrl && tab.pendingUrl !== tab.url

export async function inspectActiveTab(tabs, settings, { includeDomainLists = true, resolveProtection, resolveFiltering } = {}) {
  let tab
  let changed = false
  let finished = false
  const onUpdated = (id, info) => {
    if (id === tab.id && (info.status === 'loading' || info.url !== undefined)) changed = true
  }
  try {
    // 설정을 읽는 동안에도 처음 선택한 탭의 새로고침을 감지한다.
    const target = tabs.query(active).then(([initial]) => {
      tab = initial
      if (!finished && Number.isInteger(tab?.id) && tab.url) tabs.onUpdated?.addListener(onUpdated)
    })
    const [, { showHostSignals, domainLists, verifiedLists, protectionIntent, filteringIntent }] = await Promise.all([
      target,
      settings.getSettings({
        includeProtectionIntent: Boolean(resolveProtection),
        ...(resolveFiltering ? { includeFilteringIntent: true } : {})
      })
    ])
    const filtering = resolveFiltering ? await resolveFiltering(filteringIntent) : undefined
    const protection = resolveProtection ? await resolveProtection(protectionIntent) : undefined
    const parsed = normalizeWebUrl(navigating(tab) ? undefined : tab?.url)
    if (parsed.status === 'ok') {
      const [current] = await tabs.query(active)
      if (changed || !current || navigating(current) || current.id !== tab.id ||
          current.windowId !== tab.windowId || current.url !== tab.url) {
        changed = true
      }
    }
    const listStatus = domainLists.userListsPartial
      ? { userListsPartial: true, userListIssues: domainLists.userListIssues }
      : {}
    return {
      result: changed ? { status: 'changed' } : describeUrl(parsed, showHostSignals),
      risk: assessNormalizedRisk(changed ? normalizeWebUrl(undefined) : parsed, domainLists, verifiedLists),
      showHostSignals,
      domainLists: includeDomainLists ? domainLists : listStatus,
      ...(resolveFiltering ? { filtering } : {}),
      ...(resolveProtection ? { protection } : {})
    }
  } finally {
    // 설정 실패가 첫 탭 응답보다 앞서도 뒤늦게 리스너를 남기지 않는다.
    finished = true
    if (Number.isInteger(tab?.id) && tab.url) tabs.onUpdated?.removeListener(onUpdated)
  }
}
