import { MAX_LIST_ENTRIES, normalizeDomainEntries, normalizeDomainList } from '../core/domain-validator.mjs'
import { FILTER_EXCEPTION_LIMIT } from '../rules/filtering-policy.mjs'
import { isPublicSuffix } from '../core/domain-boundary.mjs'

const HOST_SIGNALS_KEY = 'showHostSignals'
const DOMAIN_LISTS_KEY = 'domainLists'
export const PROTECTION_ENABLED_KEY = 'protectionEnabled'
export const PROTECTION_AWAITING_LISTS_KEY = 'protectionAwaitingLists'
export const FILTERING_SETTINGS_KEY = 'filteringSettings'

const filteringDefaults = { adBlockingEnabled: false, trackerBlockingEnabled: false, exceptions: [] }
const supportedSite = host => !host.startsWith('[') && !/^\d+(?:\.\d+){3}$/.test(host) && !isPublicSuffix(host)

function filteringToggles(value) {
  return typeof value?.adBlockingEnabled === 'boolean' && typeof value?.trackerBlockingEnabled === 'boolean'
}

function readFilteringSettings(value) {
  if (value === undefined) return { ...filteringDefaults, valid: true }
  const sites = normalizeDomainEntries(value?.exceptions, FILTER_EXCEPTION_LIMIT)
  const exceptions = [...sites.domains].filter(supportedSite).sort()
  return {
    adBlockingEnabled: value?.adBlockingEnabled === true,
    trackerBlockingEnabled: value?.trackerBlockingEnabled === true,
    exceptions,
    valid: filteringToggles(value) && sites.status === 'valid' && exceptions.length === sites.domains.size
  }
}

function matchesStoredFiltering(saved, snapshot) {
  if (saved?.adBlockingEnabled !== snapshot.adBlockingEnabled ||
      saved?.trackerBlockingEnabled !== snapshot.trackerBlockingEnabled) return false
  const entries = saved.exceptions
  if (!Array.isArray(entries) || entries.length !== snapshot.exceptions.length) return false
  for (let i = 0; i < entries.length; i++) {
    if (entries[i] !== snapshot.exceptions[i]) return false
  }
  return true
}

function hostSignalSetting(value) {
  // 누락되거나 형식이 다른 저장값에는 기본 설정을 적용한다.
  return typeof value === 'boolean' ? value : true
}

function isListContainer(lists) {
  return lists !== null && typeof lists === 'object' && !Array.isArray(lists)
}

function readDomainLists(lists) {
  const invalidContainer = lists !== undefined && !isListContainer(lists)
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

function matchesStoredLists(saved, lists) {
  return isListContainer(saved) && ['blockedDomains', 'exceptionDomains'].every(key => {
    const current = saved[key]
    const validated = lists[key]
    return Array.isArray(current) && current.length === validated.length &&
      validated.every((hostname, index) => hostname === current[index])
  })
}

function protectionIntent(result, { domainLists, verifiedLists }) {
  const enabled = result[PROTECTION_ENABLED_KEY]
  const awaitingLists = result[PROTECTION_AWAITING_LISTS_KEY]
  return {
    enabled: enabled === undefined || typeof enabled === 'boolean' ? enabled : null,
    awaitingLists: awaitingLists === undefined || typeof awaitingLists === 'boolean' ? awaitingLists : null,
    listsPresent: result[DOMAIN_LISTS_KEY] !== undefined,
    listsPartial: domainLists.userListsPartial === true,
    verifiedLists
  }
}

export function createSettingsStore(area) {
  let cached
  let cachedFiltering
  let generation = 0

  function verifyFiltering(saved) {
    // 이벤트를 받기 전이어도 실제 저장소 스냅샷을 비교한 뒤에만 정규화 결과를 사용한다.
    if (cachedFiltering && matchesStoredFiltering(saved, cachedFiltering)) return cachedFiltering
    const snapshot = readFilteringSettings(saved)
    cachedFiltering = undefined
    if (snapshot.valid && matchesStoredFiltering(saved, snapshot)) {
      Object.freeze(snapshot.exceptions)
      cachedFiltering = Object.freeze(snapshot)
    }
    return snapshot
  }

  function invalidateDomainLists() {
    cached = undefined
    generation++
  }

  function verifyDomainLists(saved, startedAt) {
    // 매번 읽은 원본과 비교해 변경 이벤트가 지연돼도 오래된 Set을 사용하지 않는다.
    if (cached && (saved === undefined ? cached.unconfigured
      : !cached.unconfigured && matchesStoredLists(saved, cached.snapshot.domainLists))) {
      return cached.snapshot
    }
    const snapshot = readDomainLists(saved)
    const { domainLists } = snapshot
    if (generation === startedAt) {
      // 손상되거나 정규화가 필요한 입력은 캐시에 보관하지 않는다.
      cached = undefined
      if (!domainLists.userListsPartial && (saved === undefined || matchesStoredLists(saved, domainLists))) {
        Object.freeze(domainLists.blockedDomains)
        Object.freeze(domainLists.exceptionDomains)
        Object.freeze(domainLists)
        cached = { unconfigured: saved === undefined, snapshot }
      }
    }
    return snapshot
  }

  return {
    invalidateDomainLists,
    async getFilteringSettings() {
      const stored = await area.get(FILTERING_SETTINGS_KEY)
      return verifyFiltering(stored[FILTERING_SETTINGS_KEY])
    },
    async setFilteringSettings(value, expected) {
      if (!filteringToggles(value)) throw new TypeError('Invalid filtering switches')
      const exceptions = normalizeDomainList(value.exceptions, FILTER_EXCEPTION_LIMIT).sort()
      if (exceptions.some(host => !supportedSite(host))) throw new TypeError('Invalid filter exception site')
      // 필터링 설정만 저장해 도메인 보호 목록과 복구 표시는 유지한다.
      const saved = {
        adBlockingEnabled: value.adBlockingEnabled, trackerBlockingEnabled: value.trackerBlockingEnabled, exceptions
      }
      if (expected !== undefined) {
        // 직전 저장값을 확인한다. Storage의 읽기와 쓰기는 하나의 원자적 작업이 아니다.
        const stored = await area.get(FILTERING_SETTINGS_KEY)
        const current = verifyFiltering(stored[FILTERING_SETTINGS_KEY])
        if (!matchesStoredFiltering(expected, current) || expected.valid !== current.valid) return null
      }
      await area.set({ [FILTERING_SETTINGS_KEY]: saved })
      return saved
    },
    async getProtectionSettings() {
      const startedAt = generation
      const result = await area.get([PROTECTION_ENABLED_KEY, DOMAIN_LISTS_KEY, PROTECTION_AWAITING_LISTS_KEY])
      const lists = verifyDomainLists(result[DOMAIN_LISTS_KEY], startedAt)
      return protectionIntent(result, lists)
    },
    async setProtectionEnabled(enabled, allowInitialEmpty) {
      if (typeof enabled !== 'boolean') throw new TypeError('protectionEnabled must be a boolean')
      const values = { [PROTECTION_ENABLED_KEY]: enabled }
      // 최초 활성화도 목록 키는 쓰지 않아 다른 경로가 만든 목록을 보존한다.
      if (allowInitialEmpty) values[PROTECTION_AWAITING_LISTS_KEY] = true
      await area.set(values)
    },
    async markProtectionListsSeen() {
      await area.set({ [PROTECTION_AWAITING_LISTS_KEY]: false })
    },
    async getSettings({ includeProtectionIntent = false, includeFilteringIntent = false } = {}) {
      // 한 번 읽은 스냅샷을 검증하며, Set은 Worker 안에서 목록 대조에만 재사용한다.
      const startedAt = generation
      const keys = [HOST_SIGNALS_KEY, DOMAIN_LISTS_KEY]
      if (includeProtectionIntent) keys.push(PROTECTION_ENABLED_KEY, PROTECTION_AWAITING_LISTS_KEY)
      if (includeFilteringIntent) keys.push(FILTERING_SETTINGS_KEY)
      const result = await area.get(keys)
      const lists = verifyDomainLists(result[DOMAIN_LISTS_KEY], startedAt)
      return {
        showHostSignals: hostSignalSetting(result[HOST_SIGNALS_KEY]),
        ...lists,
        ...(includeProtectionIntent ? { protectionIntent: protectionIntent(result, lists) } : {}),
        ...(includeFilteringIntent ? { filteringIntent: verifyFiltering(result[FILTERING_SETTINGS_KEY]) } : {})
      }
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
      const startedAt = generation
      const result = await area.get(DOMAIN_LISTS_KEY)
      return verifyDomainLists(result[DOMAIN_LISTS_KEY], startedAt).domainLists
    },
    async setDomainLists(values, expected) {
      const domainLists = {
        blockedDomains: normalizeDomainList(values?.blockedDomains),
        exceptionDomains: normalizeDomainList(values?.exceptionDomains)
      }
      if (expected !== undefined) {
        const startedAt = generation
        const stored = await area.get(DOMAIN_LISTS_KEY)
        const { domainLists: current } = verifyDomainLists(stored[DOMAIN_LISTS_KEY], startedAt)
        if (!matchesStoredLists(expected, current)) return null
        const expectedIssues = expected.userListIssues ?? []
        const currentIssues = current.userListIssues ?? []
        if (expectedIssues.length !== currentIssues.length || currentIssues.some(({ list, status }, index) =>
          expectedIssues[index]?.list !== list || expectedIssues[index]?.status !== status)) return null
      }
      // 두 목록을 모두 검증한 후 한 번에 저장한다.
      await area.set({ [DOMAIN_LISTS_KEY]: domainLists, [PROTECTION_AWAITING_LISTS_KEY]: false })
      // 같은 정규화 목록을 저장한 경우 Set을 보존하되, 먼저 시작한 읽기는 캐시를 덮지 못하게 한다.
      if (cached && !cached.unconfigured && matchesStoredLists(domainLists, cached.snapshot.domainLists)) generation++
      else invalidateDomainLists()
      return domainLists
    }
  }
}
