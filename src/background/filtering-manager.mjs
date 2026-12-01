import {
  FILTER_DATA_COMMIT, FILTER_EXCEPTION_ID, FILTER_PRIORITIES, FILTER_RESOURCE_TYPES, FILTER_RULESETS, FILTER_WEB
} from '../rules/filtering-policy.mjs'

const ids = Object.values(FILTER_RULESETS)
const types = [...new Set(Object.values(FILTER_RESOURCE_TYPES).flat())]
const same = (a, b) => a?.length === b.length && b.every(value => a.includes(value))

function exceptionRule(initiatorDomains) {
  return {
    id: FILTER_EXCEPTION_ID,
    priority: FILTER_PRIORITIES.siteException,
    action: { type: 'allow' },
    condition: { ...FILTER_WEB, initiatorDomains, resourceTypes: types }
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

  function getStatus(includeExceptions = false) {
    const { state, enabled, settings: desired } = last
    return {
      state: writes || checking || forcePending || checkedRevision !== revision ? 'updating' : state,
      enabled,
      requested: desired && {
        adBlockingEnabled: desired.adBlockingEnabled,
        trackerBlockingEnabled: desired.trackerBlockingEnabled,
        ...(includeExceptions ? { exceptions: desired.exceptions } : {})
      },
      dataVersion: FILTER_DATA_COMMIT.slice(0, 12)
    }
  }

  async function reconcile(force = false) {
    checking = true
    const started = revision
    let desired
    let enabled = null
    try {
      desired = await settings.getFilteringSettings()
      const previous = last.settings
      if (!force && last.state === 'ready' && desired.valid &&
          desired.adBlockingEnabled === previous.adBlockingEnabled &&
          desired.trackerBlockingEnabled === previous.trackerBlockingEnabled &&
          same(previous.exceptions, desired.exceptions)) return

      const nativeIds = await dnr.getEnabledRulesets()
      enabled = ids.filter(id => nativeIds.includes(id))
      if (started !== revision) {
        last = { state: 'updating', enabled, settings: desired }
        return
      }
      if (!desired.valid) {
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
        await dnr.updateDynamicRules({
          removeRuleIds: actual ? [FILTER_EXCEPTION_ID] : [],
          addRules: expected ? [expected] : []
        })
      }
      if (requested.length && started === revision) await applyStatic()
      last = { state: started === revision ? 'ready' : 'updating', enabled, settings: desired }
    } catch {
      last = { state: 'failed', enabled, settings: desired ?? null }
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
    save(value) {
      if (writes >= 8) return Promise.reject(Error('Too many filtering writes'))
      writes++
      return serialize(async () => {
        await settings.setFilteringSettings(value)
        await reconcile()
      }).finally(() => { writes-- }).then(() => getStatus(true))
    }
  }
}
