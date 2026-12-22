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
  return rule.priority === desired.priority && rule.action?.type === 'allow' && Object.keys(rule.action).length === 1 &&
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
  let verifyPending = false
  let last = { state: 'updating', enabled: null, settings: null }

  function serialize(operation) {
    const result = tail.then(operation)
    tail = result.catch(() => {})
    return result
  }

  function getStatus(includeExceptions = false) {
    const { state, enabled, settings: desired } = last
    const updating = writes || checking || verifyPending || checkedRevision !== revision
    return {
      state: updating ? 'updating' : state,
      enabled,
      // 이전 예외의 확인 결과는 갱신 중인 설정의 확인 결과로 재사용하지 않는다.
      exceptionsApplied: updating ? null : last.exceptionsApplied ?? null,
      requested: desired && {
        adBlockingEnabled: desired.adBlockingEnabled,
        trackerBlockingEnabled: desired.trackerBlockingEnabled,
        ...(includeExceptions ? { exceptions: desired.exceptions, valid: desired.valid } : {})
      },
      dataVersion: FILTER_DATA_COMMIT.slice(0, 12)
    }
  }

  async function reconcile() {
    checking = true
    const started = revision
    let desired
    let enabled = null
    let exceptionsApplied = null
    const publish = state => { last = { state, enabled, settings: desired ?? null, exceptionsApplied } }
    async function stillCurrent() {
      if (started === revision) {
        const latest = await settings.getFilteringSettings()
        if (started === revision && sameIntent(desired, latest)) return true
        if (started === revision) {
          // 알림이 오기 전에 저장값이 바뀌었어도 기존 의도를 확인 완료로 표시하지 않는다.
          desired = latest
          revision++
          void schedule()
        }
      }
      publish('updating')
      return false
    }
    try {
      // 두 DNR 조회를 함께 수행한 뒤 Storage를 읽어 정상 상태에는 확인용 중복 읽기를 피한다.
      const [staticRules, dynamicRules] = await Promise.allSettled([
        Promise.resolve().then(() => dnr.getEnabledRulesets()),
        Promise.resolve().then(() => dnr.getDynamicRules({ ruleIds: [FILTER_EXCEPTION_ID] }))
      ])
      if (staticRules.status === 'rejected') throw staticRules.reason
      enabled = ids.filter(id => staticRules.value.includes(id))
      desired = await settings.getFilteringSettings()
      if (started !== revision) {
        publish('updating')
        return
      }
      if (!desired.valid) {
        if (dynamicRules.status === 'rejected') throw dynamicRules.reason
        const [actual] = dynamicRules.value
        const initiators = actual?.condition?.initiatorDomains
        const retained = initiators?.filter(host => !isPublicSuffix(host))
        // 손상 상태에서는 이미 적용된 정상 예외를 보존하고 공개 접미사만 제거한다.
        if (started === revision && retained?.length < initiators?.length) {
          await dnr.updateDynamicRules({
            removeRuleIds: [FILTER_EXCEPTION_ID],
            addRules: retained.length ? [exceptionRule(retained)] : []
          })
          if (!await stillCurrent()) return
        }
        publish(started === revision ? 'needsRepair' : 'updating')
        return
      }

      const requested = ids.filter((_, index) => index === 0 ? desired.adBlockingEnabled : desired.trackerBlockingEnabled)
      const enableRulesetIds = requested.filter(id => !enabled.includes(id))
      const disableRulesetIds = enabled.filter(id => !requested.includes(id))
      const applyStatic = async () => {
        if (!enableRulesetIds.length && !disableRulesetIds.length) return false
        await dnr.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds })
        enabled = requested
        return true
      }

      // 켜기 전 예외를 등록하고, 모두 끌 때에는 예외 삭제가 실패해도 먼저 끈다.
      const disabledStatic = !requested.length && await applyStatic()
      const expected = requested.length && desired.exceptions.length ? exceptionRule(desired.exceptions) : null
      if (dynamicRules.status === 'rejected') throw dynamicRules.reason
      const [actual] = dynamicRules.value
      if (started !== revision) {
        publish('updating')
        return
      }
      let checked = false
      if (!matchesException(actual, expected)) {
        exceptionsApplied = false
        await dnr.updateDynamicRules({
          removeRuleIds: actual ? [FILTER_EXCEPTION_ID] : [],
          addRules: expected ? [expected] : []
        })
        if (!await stillCurrent()) return
        checked = true
      }
      exceptionsApplied = true
      if (started !== revision) return publish('updating')
      const changedStatic = requested.length > 0 && await applyStatic()
      if ((changedStatic || (disabledStatic && !checked)) && !await stillCurrent()) return
      publish(started === revision ? 'ready' : 'updating')
    } catch {
      publish('failed')
    } finally {
      checking = false
      checkedRevision = started
    }
  }

  function schedule(verify = false) {
    verifyPending ||= verify
    if (!scheduled) {
      scheduled = serialize(async () => {
        scheduled = undefined
        const shouldVerify = verifyPending || checkedRevision !== revision
        verifyPending = false
        if (shouldVerify) await reconcile()
      }).then(() => getStatus(true))
    }
    return scheduled
  }

  async function readStatus(includeExceptions = false) {
    await schedule(true)
    return getStatus(includeExceptions)
  }

  return {
    getStatus,
    readStatus,
    async initialize() {
      initialization ??= schedule().then(() => {})
      await initialization
      return getStatus(true)
    },
    settingsChanged() {
      revision++
      return schedule()
    },
    refresh: (includeExceptions = true) => readStatus(includeExceptions),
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
