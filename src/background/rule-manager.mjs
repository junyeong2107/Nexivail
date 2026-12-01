import { normalizeDomainEntries } from '../core/domain-validator.mjs'
import { compileProtectionRules } from '../core/rule-compiler.mjs'
import { knownRiskDomains } from '../rules/domain-catalog.mjs'
import { isProtectionRuleId, MAX_DYNAMIC_RULES, MAX_REGEX_RULES } from '../rules/protection-policy.mjs'

function sameRule(current, wanted) {
  const { condition, action } = current
  const expected = wanted.condition
  const sameDomains = expected.requestDomains
    ? condition.requestDomains?.length === 1 && condition.requestDomains[0] === expected.requestDomains[0]
    : condition.requestDomains === undefined
  // 조건의 배열 순서나 Chrome이 붙인 기본값 때문에 동일 규칙을 다시 등록하지 않는다.
  return current.priority === wanted.priority && action.type === wanted.action.type &&
    Object.keys(action).length === 1 && condition.regexFilter === expected.regexFilter &&
    Object.keys(condition).every(key => ['regexFilter', 'resourceTypes', 'requestDomains', 'isUrlFilterCaseSensitive'].includes(key)) &&
    sameDomains &&
    !condition.isUrlFilterCaseSensitive && Array.isArray(condition.resourceTypes) &&
    condition.resourceTypes.length === expected.resourceTypes.length &&
    expected.resourceTypes.every(type => condition.resourceTypes.includes(type))
}

export function createRuleManager(dnr, settings) {
  const known = normalizeDomainEntries(knownRiskDomains)
  const knownRiskAvailable = known.domains.size > 0
  let tail = Promise.resolve()
  let scheduled
  let last
  let revision = 0

  function serialize(operation) {
    const job = tail.then(operation)
    tail = job.catch(() => {})
    return job
  }

  async function reconcile() {
    const startedAt = revision
    let state = 'unverified'
    let desiredEnabled = null
    let ruleCount = null
    let exceptionCount = null
    const result = () => (last = { state, desiredEnabled, ruleCount, exceptionCount, knownRiskAvailable })
    try {
      const current = await dnr.getDynamicRules()
      const own = current.filter(rule => isProtectionRuleId(rule.id))
      ruleCount = own.length
      const { enabled, listsPresent, listsPartial, verifiedLists } = await settings.getProtectionSettings()
      if (typeof enabled === 'boolean') desiredEnabled = enabled
      else if (enabled === undefined && own.length === 0) desiredEnabled = false
      if (desiredEnabled === null || (desiredEnabled && (!listsPresent || listsPartial || known.partial))) {
        // 손상된 설정으로 기존 규칙을 비우지 않는다. 명시적 비활성화는 그대로 처리한다.
        state = 'needsRepair'
        return result()
      }

      const wanted = desiredEnabled
        ? compileProtectionRules(verifiedLists.blocked.domains, verifiedLists.exceptions.domains, known.domains)
        : []
      const wantedById = new Map(wanted.map(rule => [rule.id, rule]))
      const removeRuleIds = []
      for (const rule of own) {
        const replacement = wantedById.get(rule.id)
        if (replacement && sameRule(rule, replacement)) wantedById.delete(rule.id)
        else removeRuleIds.push(rule.id)
      }
      const addRules = [...wantedById.values()]

      if (addRules.length) {
        const foreignCount = current.length - own.length
        const foreignRegexCount = current.filter(rule => !isProtectionRuleId(rule.id) && rule.condition.regexFilter).length
        if (foreignCount + wanted.length > (dnr.MAX_NUMBER_OF_DYNAMIC_RULES ?? MAX_DYNAMIC_RULES) ||
            foreignRegexCount + wanted.length > (dnr.MAX_NUMBER_OF_REGEX_RULES ?? MAX_REGEX_RULES)) {
          state = 'quotaExceeded'
          return result()
        }
        // 확인할 규칙 수를 나누고, 기존 규칙에는 RE2 검사를 반복하지 않는다.
        for (let offset = 0; offset < addRules.length; offset += 32) {
          const checks = await Promise.all(addRules.slice(offset, offset + 32).map(({ condition }) =>
            dnr.isRegexSupported({ regex: condition.regexFilter, isCaseSensitive: false, requireCapturing: false })))
          if (checks.some(check => !check.isSupported)) {
            state = 'unsupportedRule'
            return result()
          }
        }
      }
      // 변경을 확인한 뒤 기존 스냅샷의 규칙을 제출하거나 정상 상태로 표시하지 않는다.
      if (startedAt !== revision) return result()
      if (addRules.length || removeRuleIds.length) {
        state = 'updateFailed'
        // Chrome은 같은 호출의 추가·삭제를 원자적으로 적용한다.
        await dnr.updateDynamicRules({ removeRuleIds, addRules })
        ruleCount = wanted.length
      }
      if (startedAt !== revision) {
        state = 'unverified'
        return result()
      }
      state = desiredEnabled ? (ruleCount ? 'active' : 'enabledEmpty') : 'disabled'
      exceptionCount = desiredEnabled ? verifiedLists.exceptions.domains.size : 0
    } catch {
      // Chrome 및 저장소의 오류 원문은 팝업 응답에 노출하지 않는다.
    }
    return result()
  }

  function refresh() {
    if (!scheduled) {
      scheduled = serialize(() => {
        scheduled = undefined
        return reconcile()
      })
    }
    return scheduled
  }

  async function getStatus() {
    await tail
    return last ?? refresh()
  }

  return {
    refresh,
    settingsChanged() {
      revision++
      return refresh()
    },
    getStatus,
    setEnabled(value) {
      return serialize(async () => {
        if (typeof value !== 'boolean') throw new TypeError('protectionEnabled must be a boolean')
        const saved = value ? await settings.getProtectionSettings() : null
        const createEmptyLists = value && saved.enabled !== true && !saved.listsPresent &&
          !(await dnr.getDynamicRules()).some(rule => isProtectionRuleId(rule.id))
        // 원하는 설정을 먼저 저장한다. 재실행에서도 저장값과 DNR을 다시 비교한다.
        await settings.setProtectionEnabled(value, createEmptyLists)
        await reconcile()
      }).then(getStatus)
    },
    setDomainLists(value) {
      return serialize(async () => {
        const saved = await settings.setDomainLists(value)
        await reconcile()
        return saved
      })
    }
  }
}
