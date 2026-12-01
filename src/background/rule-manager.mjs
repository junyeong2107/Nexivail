import { normalizeDomainEntries } from '../core/domain-validator.mjs'
import { compileProtectionRules, selectProtectionHosts } from '../core/rule-compiler.mjs'
import { knownRiskDomains } from '../rules/domain-catalog.mjs'
import { isProtectionRuleId, MAX_DYNAMIC_RULES, MAX_REGEX_RULES } from '../rules/protection-policy.mjs'

const conditionKeys = ['regexFilter', 'resourceTypes', 'requestDomains', 'isUrlFilterCaseSensitive']

function sameRule(current, wanted) {
  const { condition, action } = current
  const expected = wanted.condition
  const sameDomains = expected.requestDomains
    ? condition.requestDomains?.length === 1 && condition.requestDomains[0] === expected.requestDomains[0]
    : condition.requestDomains === undefined
  // 조건의 배열 순서나 Chrome이 붙인 기본값 때문에 동일 규칙을 다시 등록하지 않는다.
  return current.priority === wanted.priority && action.type === wanted.action.type &&
    Object.keys(action).length === 1 && condition.regexFilter === expected.regexFilter &&
    Object.keys(condition).every(key => conditionKeys.includes(key)) &&
    sameDomains &&
    !condition.isUrlFilterCaseSensitive && Array.isArray(condition.resourceTypes) &&
    condition.resourceTypes.length === expected.resourceTypes.length &&
    expected.resourceTypes.every(type => condition.resourceTypes.includes(type))
}

function sameHosts(left, right) {
  if (left === right) return true
  if (left.size !== right.size) return false
  for (const host of left) if (!right.has(host)) return false
  return true
}

function sameIntent(left, right) {
  if (!left || !right || left.enabled !== right.enabled || left.listsPresent !== right.listsPresent ||
      left.listsPartial !== right.listsPartial) return false
  return left.verifiedLists === right.verifiedLists || (
    sameHosts(left.verifiedLists.blocked.domains, right.verifiedLists.blocked.domains) &&
    sameHosts(left.verifiedLists.exceptions.domains, right.verifiedLists.exceptions.domains)
  )
}

export function createRuleManager(dnr, settings) {
  const known = normalizeDomainEntries(knownRiskDomains)
  const knownRiskAvailable = known.domains.size > 0
  let tail = Promise.resolve()
  let scheduled
  let last
  let confirmed
  let revision = 0
  let pending = 0
  let writing = false
  let initialized = false

  function serialize(operation) {
    pending++
    const job = tail.then(operation).finally(() => { pending-- })
    tail = job.catch(() => {})
    return job
  }

  async function writeIntent(write) {
    const startedAt = revision
    writing = true
    try {
      const saved = await write()
      revision++
      return saved
    } catch (error) {
      // 쓰기가 실패해도 그 사이에 받은 외부 변경은 새로 확인한다.
      if (startedAt !== revision) schedule(false)
      throw error
    } finally {
      writing = false
    }
  }

  async function reconcile(force = false) {
    const startedAt = revision
    let state = 'unverified'
    let desiredEnabled = null
    let ruleCount = null
    let exceptionCount = null
    let unsupportedHost
    const result = () => (last = {
      state, desiredEnabled, ruleCount, exceptionCount, knownRiskAvailable,
      ...(unsupportedHost === undefined ? {} : { unsupportedHost })
    })
    try {
      const intent = await settings.getProtectionSettings()
      // 저장 원본을 확인한 뒤 이미 일치가 확인된 정책이면 Chrome 규칙을 다시 읽거나 만들지 않는다.
      if (startedAt === revision && !force && sameIntent(confirmed, intent)) return last
      confirmed = undefined
      if (startedAt !== revision) return result()

      const current = await dnr.getDynamicRules()
      const own = []
      let foreignRegex = 0
      for (const rule of current) {
        if (isProtectionRuleId(rule.id)) own.push(rule)
        else if (rule.condition.regexFilter) foreignRegex++
      }
      ruleCount = own.length
      if (startedAt !== revision) return result()
      const { enabled, listsPresent, listsPartial, verifiedLists } = intent
      if (typeof enabled === 'boolean') desiredEnabled = enabled
      else if (enabled === undefined && own.length === 0) desiredEnabled = false
      if (desiredEnabled === null || (desiredEnabled && (!listsPresent || listsPartial || known.partial))) {
        // 손상된 설정으로 기존 규칙을 비우지 않는다. 명시적 비활성화는 그대로 처리한다.
        state = 'needsRepair'
        return result()
      }

      const capacity = Math.min(
        (dnr.MAX_NUMBER_OF_DYNAMIC_RULES ?? MAX_DYNAMIC_RULES) - (current.length - own.length),
        (dnr.MAX_NUMBER_OF_REGEX_RULES ?? MAX_REGEX_RULES) - foreignRegex
      )
      const hosts = desiredEnabled
        ? selectProtectionHosts(verifiedLists.blocked.domains, verifiedLists.exceptions.domains, known.domains, capacity)
        : []
      if (hosts === null) {
        state = 'quotaExceeded'
        return result()
      }
      const wanted = hosts.length ? compileProtectionRules(hosts) : []
      const wantedById = new Map(wanted.map(rule => [rule.id, rule]))
      const removeRuleIds = []
      for (const rule of own) {
        const replacement = wantedById.get(rule.id)
        if (replacement && sameRule(rule, replacement)) wantedById.delete(rule.id)
        else removeRuleIds.push(rule.id)
      }
      const addRules = [...wantedById.values()]

      // 확인할 규칙 수를 나누고, 기존 규칙에는 RE2 검사를 반복하지 않는다.
      for (let offset = 0; offset < addRules.length; offset += 32) {
        const checks = await Promise.all(addRules.slice(offset, offset + 32).map(({ condition }) =>
          dnr.isRegexSupported({ regex: condition.regexFilter, isCaseSensitive: false, requireCapturing: false })))
        if (startedAt !== revision) return result()
        const rejected = checks.findIndex(check => !check.isSupported)
        if (rejected !== -1) {
          state = 'unsupportedRule'
          const ruleId = addRules[offset + rejected].id
          unsupportedHost = hosts[wanted.findIndex(rule => rule.id === ruleId)]
          return result()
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
      confirmed = intent
    } catch {
      // Chrome 및 저장소의 오류 원문은 팝업 응답에 노출하지 않는다.
      confirmed = undefined
    }
    return result()
  }

  function schedule(force) {
    if (scheduled) {
      scheduled.force ||= force
      return scheduled.job
    }
    const request = { force }
    scheduled = request
    request.job = serialize(() => {
      scheduled = undefined
      return reconcile(request.force)
    })
    return request.job
  }

  function initialize() {
    if (initialized) return tail.then(() => last)
    initialized = true
    return schedule(true)
  }

  function updatingState(intent) {
    return {
      state: 'updating', desiredEnabled: typeof intent?.enabled === 'boolean' ? intent.enabled : null,
      ruleCount: null, exceptionCount: null, knownRiskAvailable
    }
  }

  async function getStatus() {
    const observed = tail
    await observed
    return observed === tail ? (last ?? initialize()) : updatingState()
  }

  return {
    initialize,
    refresh: () => schedule(true),
    settingsChanged() {
      revision++
      // 저장 대기 중에 받은 알림은 해당 쓰기 직후의 Storage 읽기에 합친다.
      if (!writing) return schedule(false)
    },
    getStatus,
    async getStatusForInspection(intent) {
      if (pending && last) return updatingState(intent)
      const status = await getStatus()
      if (status.state === 'updating' || pending) return updatingState(intent)
      if (confirmed && !sameIntent(confirmed, intent)) {
        // 아직 변경 알림을 못 받았어도 팝업이 읽은 설정과 다른 상태를 활성으로 표시하지 않는다.
        schedule(false)
        return updatingState(intent)
      }
      return status
    },
    setEnabled(value) {
      return serialize(async () => {
        if (typeof value !== 'boolean') throw new TypeError('protectionEnabled must be a boolean')
        const saved = value ? await settings.getProtectionSettings() : null
        const createEmptyLists = value && saved.enabled !== true && !saved.listsPresent &&
          !(await dnr.getDynamicRules()).some(rule => isProtectionRuleId(rule.id))
        // 원하는 설정을 먼저 저장한다. 재실행에서도 저장값과 DNR을 다시 비교한다.
        await writeIntent(() => settings.setProtectionEnabled(value, createEmptyLists))
        await reconcile()
      }).then(getStatus)
    },
    setDomainLists(value) {
      return serialize(async () => {
        const saved = await writeIntent(() => settings.setDomainLists(value))
        await reconcile()
        return saved
      })
    }
  }
}
