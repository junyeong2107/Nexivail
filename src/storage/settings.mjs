import { MAX_LIST_ENTRIES, normalizeDomainEntries, normalizeDomainList } from '../core/domain-validator.mjs'

const HOST_SIGNALS_KEY = 'showHostSignals'
const DOMAIN_LISTS_KEY = 'domainLists'

export function createSettingsStore(area) {
  return {
    async getHostSignals() {
      const result = await area.get(HOST_SIGNALS_KEY)
      const value = result[HOST_SIGNALS_KEY]
      // 누락되거나 형식이 다른 저장값에는 기본 설정을 적용한다.
      return typeof value === 'boolean' ? value : true
    },
    async setHostSignals(value) {
      if (typeof value !== 'boolean') throw new TypeError('showHostSignals must be a boolean')
      await area.set({ [HOST_SIGNALS_KEY]: value })
    },
    async getDomainLists() {
      const result = await area.get(DOMAIN_LISTS_KEY)
      const lists = result[DOMAIN_LISTS_KEY]
      const blocked = normalizeDomainEntries(lists?.blockedDomains, MAX_LIST_ENTRIES)
      const exceptions = normalizeDomainEntries(lists?.exceptionDomains, MAX_LIST_ENTRIES)
      const invalidContainer = lists !== undefined &&
        (lists === null || typeof lists !== 'object' || Array.isArray(lists))
      return {
        blockedDomains: [...blocked.domains],
        exceptionDomains: [...exceptions.domains],
        ...(invalidContainer || blocked.partial || exceptions.partial ? { userListsPartial: true } : {})
      }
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
