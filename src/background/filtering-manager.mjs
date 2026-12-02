import {
  FILTER_DATA_COMMIT, FILTER_EXCEPTION_ID, FILTER_PRIORITIES, FILTER_RESOURCE_TYPES, FILTER_RULESETS, FILTER_WEB
} from '../rules/filtering-policy.mjs'
import { isPublicSuffix } from '../core/domain-boundary.mjs'

const ids = Object.values(FILTER_RULESETS)
const types = [...new Set(Object.values(FILTER_RESOURCE_TYPES).flat())]
const same = (a, b) => a?.length === b.length && b.every(value => a.includes(value))
const sameIntent = (a, b) => a && b && a.valid === b.valid &&
  a.adBlockingEnabled === b.adBlockingEnabled && a.trackerBlockingEnabled === b.trackerBlockingEnabled &&
  same(a.exceptions, b.exceptions)

function exceptionRule(initiatorDomains) {
  return {
    id: FILTER_EXCEPTION_ID,
    priority: FILTER_PRIORITIES.siteException,
    action: { type: 'allow' },
    condition: { ...FILTER_WEB, initiatorDomains: [...initiatorDomains], resourceTypes: types }
  }
}

function matchesException(rule, desired) {
  if (!desired || !rule) return !desired && !rule
  const { condition } = rule
  return rule.priority === desired.priority && rule.action?.type === 'allow' &&
    Object.keys(condition ?? {}).length === Object.keys(desired.condition).length &&
    condition.urlFilter === FILTER_WEB.urlFilter && condition.domainType === FILTER_WEB.domainType &&
    same(condition.resourceTypes, types) && same(condition.initiatorDomains, desired.condition.initiatorDomains)
}

export function createFilteringManager(dnr, settings) {
  let tail = Promise.resolve()
  let checking = false
  let writes = 0
  let revision = 0
  let checkedRevision = -1
  let scheduled
  let initialization
  let forcePending = false
  let last = { state: 'updating', enabled: null, settings: null }

  function serialize(operation) {
    const result = tail.then(operation)
    tail = result.catch(() => {})
    return result
  }

  function getStatus(includeExceptions = false, desired = last.settings) {
    const { state, enabled } = last
    const matches = desired === last.settings || sameIntent(desired, last.settings)
    const updating = !matches || writes || checking || forcePending || checkedRevision !== revision
    return {
      state: updating ? 'updating' : state,
      enabled,
      // 이전 예외의 확인 결과는 갱신 중인 설정의 확인 결과로 재사용하지 않는다.
      exceptionsApplied: !matches ? false : updating ? null : last.exceptionsApplied ?? null,
      requested: desired && {
        adBlockingEnabled: desired.adBlockingEnabled,
        trackerBlockingEnabled: desired.trackerBlockingEnabled,
        ...(includeExceptions ? { exceptions: desired.exceptions, valid: desired.valid } : {})
      },
      dataVersion: FILTER_DATA_COMMIT.slice(0, 12)
    }
  }

  function statusForInspection(desired, includeExceptions) {
    // 2026-12-02 08:36:22 KST 기준은 마지막 이벤트의 적용 상태를 표시했다.
    // 같은 날 09:07~09:11 KST 수정에서 현재 저장 의도와 확인 상태를 비교하도록 변경했다.
    if (!sameIntent(desired, last.settings) && !checking && !writes && !scheduled) {
      revision++
      void schedule()
    }
    return getStatus(includeExceptions, desired)
  }

  async function reconcile(force = false) {
    checking = true
    const started = revision
    let desired
    let enabled = null
    let exceptionsApplied = null
    try {
      desired = await settings.getFilteringSettings()
      if (!force && last.state === 'ready' && sameIntent(desired, last.settings)) return

      const nativeIds = await dnr.getEnabledRulesets()
      enabled = ids.filter(id => nativeIds.includes(id))
      if (started !== revision) {
        last = { state: 'updating', enabled, settings: desired }
        return
      }
      if (!desired.valid) {
        const [actual] = await dnr.getDynamicRules({ ruleIds: [FILTER_EXCEPTION_ID] })
        const initiators = actual?.condition?.initiatorDomains
        const retained = initiators?.filter(host => !isPublicSuffix(host))
        // 손상 상태에서는 이미 적용된 정상 예외를 보존하고 공개 접미사만 제거한다.
        if (started === revision && retained?.length < initiators?.length) {
          await dnr.updateDynamicRules({
            removeRuleIds: [FILTER_EXCEPTION_ID],
            addRules: retained.length ? [exceptionRule(retained)] : []
          })
        }
        last = { state: 'needsRepair', enabled, settings: desired }
        return
      }

      const requested = ids.filter((_, index) => index === 0 ? desired.adBlockingEnabled : desired.trackerBlockingEnabled)
      const enableRulesetIds = requested.filter(id => !enabled.includes(id))
      const disableRulesetIds = enabled.filter(id => !requested.includes(id))
      const applyStatic = async () => {
        if (!enableRulesetIds.length && !disableRulesetIds.length) return
        await dnr.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds })
        enabled = requested
      }

      // 켜기 전 예외를 등록하고, 모두 끌 때에는 예외 삭제가 실패해도 먼저 끈다.
      if (!requested.length) await applyStatic()
      const expected = requested.length && desired.exceptions.length ? exceptionRule(desired.exceptions) : null
      const [actual] = await dnr.getDynamicRules({ ruleIds: [FILTER_EXCEPTION_ID] })
      if (started !== revision) {
        last = { state: 'updating', enabled, settings: desired }
        return
      }
      if (!matchesException(actual, expected)) {
        exceptionsApplied = false
        await dnr.updateDynamicRules({
          removeRuleIds: actual ? [FILTER_EXCEPTION_ID] : [],
          addRules: expected ? [expected] : []
        })
      }
      exceptionsApplied = true
      if (requested.length && started === revision) await applyStatic()
      last = { state: started === revision ? 'ready' : 'updating', enabled, settings: desired, exceptionsApplied }
    } catch {
      last = { state: 'failed', enabled, settings: desired ?? null, exceptionsApplied }
    } finally {
      checking = false
      checkedRevision = started
    }
  }

  function schedule(force = false) {
    forcePending ||= force
    if (!scheduled) {
      scheduled = serialize(async () => {
        scheduled = undefined
        const verify = forcePending
        forcePending = false
        if (verify || checkedRevision !== revision) await reconcile(verify)
      }).then(() => getStatus(true))
    }
    return scheduled
  }

  return {
    getStatus,
    statusForInspection,
    async readStatus(includeExceptions = false) {
      try {
        return statusForInspection(await settings.getFilteringSettings(), includeExceptions)
      } catch {
        return { ...getStatus(), state: 'failed', requested: null, exceptionsApplied: null }
      }
    },
    async initialize() {
      initialization ??= schedule().then(() => {})
      await initialization
      return getStatus(true)
    },
    settingsChanged() {
      revision++
      return schedule()
    },
    refresh: () => schedule(true),
    save(value, observe, expected) {
      if (writes >= 8) return Promise.reject(Error('Too many filtering writes'))
      writes++
      return serialize(async () => {
        const previous = observe ? await settings.getFilteringSettings().catch(() => null) : null
        const saved = await settings.setFilteringSettings(value, expected)
        if (saved === null) return { conflict: true }
        await reconcile()
        if (observe) {
          const matches = checkedRevision === revision && sameIntent({ ...saved, valid: true }, last.settings)
          observe(previous, saved, matches ? last : { state: 'unverified' })
        }
      }).finally(() => { writes-- }).then(result => result ?? getStatus(true))
    }
  }
}
