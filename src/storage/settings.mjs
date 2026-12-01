import { MAX_LIST_ENTRIES, normalizeDomainEntries, normalizeDomainList } from '../core/domain-validator.mjs'

const HOST_SIGNALS_KEY = 'showHostSignals'
const DOMAIN_LISTS_KEY = 'domainLists'

function hostSignalSetting(value) {
  // 누락되거나 형식이 다른 저장값에는 기본 설정을 적용한다.
  return typeof value === 'boolean' ? value : true
}

function readDomainLists(lists) {
  const invalidContainer = lists !== undefined &&
    (lists === null || typeof lists !== 'object' || Array.isArray(lists))
  const saved = invalidContainer ? undefined : lists
  const blocked = normalizeDomainEntries(saved?.blockedDomains, MAX_LIST_ENTRIES)
  const exceptions = normalizeDomainEntries(saved?.exceptionDomains, MAX_LIST_ENTRIES)
  const userListIssues = []
  // 첫 설치에는 목록이 없어도 정상이다. 저장된 객체에서 빠진 키는 미확인 상태로 전달한다.
  if (invalidContainer) {
    userListIssues.push({ status: 'invalidContainer' })
  } else if (saved !== undefined) {
    if (blocked.status !== 'valid') userListIssues.push({ list: 'blockedDomains', status: blocked.status })
    if (exceptions.status !== 'valid') userListIssues.push({ list: 'exceptionDomains', status: exceptions.status })
  }
  return {
    domainLists: {
      blockedDomains: [...blocked.domains],
      exceptionDomains: [...exceptions.domains],
      ...(userListIssues.length ? { userListsPartial: true, userListIssues } : {})
    },
    verifiedLists: { blocked, exceptions }
  }
}

export function createSettingsStore(area) {
  return {
    async getSettings() {
      // 한 번 읽은 스냅샷을 검증하며, Set은 Worker 안에서 목록 대조에만 재사용한다.
      const result = await area.get([HOST_SIGNALS_KEY, DOMAIN_LISTS_KEY])
      return { showHostSignals: hostSignalSetting(result[HOST_SIGNALS_KEY]), ...readDomainLists(result[DOMAIN_LISTS_KEY]) }
    },
    async getHostSignals() {
      const result = await area.get(HOST_SIGNALS_KEY)
      return hostSignalSetting(result[HOST_SIGNALS_KEY])
    },
    async setHostSignals(value) {
      if (typeof value !== 'boolean') throw new TypeError('showHostSignals must be a boolean')
      await area.set({ [HOST_SIGNALS_KEY]: value })
    },
    async getDomainLists() {
      const result = await area.get(DOMAIN_LISTS_KEY)
      return readDomainLists(result[DOMAIN_LISTS_KEY]).domainLists
    },
    async setDomainLists(values) {
      const domainLists = {
        blockedDomains: normalizeDomainList(values?.blockedDomains),
        exceptionDomains: normalizeDomainList(values?.exceptionDomains)
      }
      // 두 목록을 모두 검증한 후 한 번에 저장한다.
      await area.set({ [DOMAIN_LISTS_KEY]: domainLists })
      return domainLists
    }
  }
}
