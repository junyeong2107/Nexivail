import { normalizeDomainEntries } from '../core/domain-validator.mjs'
import { compileProtectionRules, selectProtectionHosts } from '../core/rule-compiler.mjs'
import { knownRiskDomains } from '../rules/domain-catalog.mjs'
import { isProtectionRuleId, MAX_DYNAMIC_RULES, MAX_REGEX_RULES } from '../rules/protection-policy.mjs'

const conditionKeys = ['regexFilter', 'resourceTypes', 'requestDomains', 'isUrlFilterCaseSensitive']
// 필터링 저장과 같은 요청 상한을 쓰고 포화 상태에서도 끄기 한 건을 받는다.
const MAX_WRITES = 8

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
      left.listsPartial !== right.listsPartial || left.awaitingLists !== right.awaitingLists) return false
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
  let revision = 0
  let pending = 0
  let writes = 0
  let writing = false
  let initialized = false
  let compiled

  function serialize(operation) {
    pending++
    const job = tail.then(operation).finally(() => { pending-- })
    tail = job.catch(() => {})
    return job
  }

  function queueWrite(operation, disabling = false) {
    if (writes >= MAX_WRITES + Number(disabling)) return Promise.resolve({ busy: true })
    writes++
    return serialize(operation).finally(() => { writes-- })
  }

  async function writeIntent(write) {
    const startedAt = revision
    writing = true
    try {
      const saved = await write()
      if (saved !== null) revision++
      return saved
    } catch (error) {
      // 쓰기가 실패해도 그 사이에 받은 외부 변경은 새로 확인한다.
      if (startedAt !== revision) schedule()
      throw error
    } finally {
      writing = false
    }
  }

  async function reconcile() {
    let startedAt = revision
    let intent
    let state = 'unverified'
    let desiredEnabled = null
    let ruleCount = null
    let exceptionCount = null
    let unsupportedHost
    const result = () => {
      const status = {
        state, desiredEnabled, ruleCount, exceptionCount, knownRiskAvailable,
        ...(unsupportedHost === undefined ? {} : { unsupportedHost })
      }
      // 실패 상태에도 검증 대상 의도를 연결해 다른 설정에 이전 오류를 표시하지 않는다.
      last = { status, intent: startedAt === revision ? intent : undefined }
      return status
    }
    try {
      // 저장 의도가 같아도 다른 Chrome 실행에서 실제 규칙이 달라질 수 있다.
      let current = await dnr.getDynamicRules()
      intent = await settings.getProtectionSettings()
      if (startedAt !== revision) return result()

      if (intent.listsPresent && intent.awaitingLists !== false) {
        // 새 Worker가 살아나도 이미 존재했던 목록의 손실을 최초 설치로 처리하지 않는다.
        try {
          await writeIntent(() => settings.markProtectionListsSeen())
        } catch (error) {
          // 초기화 기록이 실패해도 명시적으로 끈 규칙은 제거할 수 있어야 한다.
          if (intent.enabled === true) throw error
        }
        startedAt = revision
        intent = undefined
        intent = await settings.getProtectionSettings()
        if (startedAt !== revision ||
            (intent.enabled === true && intent.listsPresent && intent.awaitingLists !== false)) return result()
        current = await dnr.getDynamicRules()
      }
      const own = []
      let foreignRegex = 0
      for (const rule of current) {
        if (isProtectionRuleId(rule.id)) own.push(rule)
        else if (rule.condition?.regexFilter) foreignRegex++
      }
      ruleCount = own.length
      if (startedAt !== revision) return result()
      const { enabled, listsPresent, listsPartial, awaitingLists, verifiedLists } = intent
      if (typeof enabled === 'boolean') desiredEnabled = enabled
      else if (enabled === undefined && own.length === 0) desiredEnabled = false
      const initialEmpty = !listsPresent && awaitingLists === true && own.length === 0
      if (desiredEnabled === null || (desiredEnabled && ((!listsPresent && !initialEmpty) || listsPartial || known.partial))) {
        // 손상된 설정으로 기존 규칙을 비우지 않는다. 명시적 비활성화는 그대로 처리한다.
        state = 'needsRepair'
        return result()
      }

      const capacity = Math.min(
        (dnr.MAX_NUMBER_OF_DYNAMIC_RULES ?? MAX_DYNAMIC_RULES) - (current.length - own.length),
        (dnr.MAX_NUMBER_OF_REGEX_RULES ?? MAX_REGEX_RULES) - foreignRegex
      )
      // 동일한 검증 목록의 컴파일만 재사용한다. 실제 DNR 조회와 용량 계산은 매번 수행한다.
      if (desiredEnabled && (compiled?.lists !== verifiedLists || compiled.capacity !== capacity)) {
        const hosts = selectProtectionHosts(verifiedLists.blocked.domains, verifiedLists.exceptions.domains, known.domains, capacity)
        compiled = { lists: verifiedLists, capacity, hosts, rules: hosts && compileProtectionRules(hosts) }
      }
      const hosts = desiredEnabled ? compiled.hosts : []
      if (hosts === null) {
        state = 'quotaExceeded'
        return result()
      }
      const wanted = desiredEnabled ? compiled.rules : []
      const wantedById = new Map(wanted.map(rule => [rule.id, rule]))
      const removeRuleIds = []
      for (const rule of own) {
        const replacement = wantedById.get(rule.id)
        if (replacement && sameRule(rule, replacement)) wantedById.delete(rule.id)
        else removeRuleIds.push(rule.id)
      }
      const addRules = [...wantedById.values()]

      // 옵션은 고정되어 있다. 이 작업의 같은 정규식만 합치고 실제 도메인별 규칙은 보존한다.
      let representatives = addRules
      if (addRules.length > 1) {
        const seenRegex = new Set()
        representatives = addRules.filter(({ condition }) => {
          if (seenRegex.has(condition.regexFilter)) return false
          seenRegex.add(condition.regexFilter)
          return true
        })
      }
      // 서로 다른 정규식도 최대 32개씩 확인한다.
      for (let offset = 0; offset < representatives.length; offset += 32) {
        const checks = await Promise.all(representatives.slice(offset, offset + 32).map(({ condition }) =>
          dnr.isRegexSupported({ regex: condition.regexFilter, isCaseSensitive: false, requireCapturing: false })))
        if (startedAt !== revision) return result()
        const rejected = checks.findIndex(check => !check.isSupported)
        if (rejected !== -1) {
          state = 'unsupportedRule'
          const ruleId = representatives[offset + rejected].id
          unsupportedHost = hosts[wanted.findIndex(rule => rule.id === ruleId)]
          return result()
        }
      }
      // 변경을 확인한 뒤 기존 스냅샷의 규칙을 제출하거나 정상 상태로 표시하지 않는다.
      if (representatives.length && !sameIntent(intent, await settings.getProtectionSettings())) {
        schedule()
        intent = undefined
        return result()
      }
      if (startedAt !== revision) return result()
      if (addRules.length || removeRuleIds.length) {
        state = 'updateFailed'
        // Chrome은 같은 호출의 추가·삭제를 원자적으로 적용한다.
        await dnr.updateDynamicRules({ removeRuleIds, addRules })
        ruleCount = wanted.length
        state = 'unverified'
        if (startedAt === revision && !sameIntent(intent, await settings.getProtectionSettings())) {
          // DNR 실행 중 저장값이 바뀌었지만 변경 이벤트가 늦게 도착할 수 있다.
          schedule()
          intent = undefined
          return result()
        }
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

  function schedule() {
    scheduled ??= serialize(() => {
      scheduled = undefined
      return reconcile()
    })
    return scheduled
  }

  function initialize() {
    if (initialized) return tail.then(() => last?.status)
    initialized = true
    return schedule()
  }

  function updatingState(intent) {
    return {
      state: 'updating', desiredEnabled: typeof intent?.enabled === 'boolean' ? intent.enabled : null,
      ruleCount: null, exceptionCount: null, knownRiskAvailable
    }
  }

  async function pendingStatus() {
    await tail
    return pending ? updatingState() : last?.status
  }

  async function getStatus() {
    if (pending) return pendingStatus()
    const status = await schedule()
    return pending ? updatingState() : status
  }

  return {
    initialize,
    refresh: schedule,
    settingsChanged() {
      revision++
      // 저장 대기 중에 받은 알림은 해당 쓰기 직후의 Storage 읽기에 합친다.
      if (!writing) return schedule()
    },
    getStatus,
    async getStatusForInspection(intent) {
      if (writes && last) return updatingState(intent)
      if (last?.intent && !sameIntent(last.intent, intent)) {
        // 아직 변경 알림을 못 받았어도 다른 설정의 적용 결과를 표시하지 않는다.
        schedule()
        return updatingState(intent)
      }
      const status = await getStatus()
      if (pending || (last?.intent && !sameIntent(last.intent, intent))) return updatingState(intent)
      return status
    },
    setEnabled(value, observe) {
      if (typeof value !== 'boolean') return Promise.reject(new TypeError('protectionEnabled must be a boolean'))
      return queueWrite(async () => {
        const saved = value ? await settings.getProtectionSettings()
          : observe ? await settings.getProtectionSettings().catch(() => null) : null
        const allowInitialEmpty = value && (saved.enabled === undefined || saved.enabled === false) &&
          !saved.listsPresent && saved.awaitingLists === undefined &&
          !(await dnr.getDynamicRules()).some(rule => isProtectionRuleId(rule.id))
        // 원하는 설정을 먼저 저장한다. 재실행에서도 저장값과 DNR을 다시 비교한다.
        await writeIntent(() => settings.setProtectionEnabled(value, allowInitialEmpty))
        const status = await reconcile()
        observe?.(saved, value, status.desiredEnabled === value ? status : { state: 'unverified' })
      }, !value).then(result => result ?? pendingStatus())
    },
    setDomainLists(value, observe, expected) {
      return queueWrite(async () => {
        const previous = observe ? await settings.getProtectionSettings().catch(() => null) : null
        const saved = await writeIntent(() => settings.setDomainLists(value, expected))
        if (saved === null) {
          // 쓰는 동안 받은 변경 알림은 여기서 검증한다. 알림이 늦어도 충돌은 최신 저장 의도를 확인한다.
          await reconcile()
          return { conflict: true }
        }
        const status = await reconcile()
        if (observe) {
          const checked = last?.intent?.verifiedLists
          const matches = checked && checked.blocked.domains.size === saved.blockedDomains.length &&
            checked.exceptions.domains.size === saved.exceptionDomains.length &&
            saved.blockedDomains.every(host => checked.blocked.domains.has(host)) &&
            saved.exceptionDomains.every(host => checked.exceptions.domains.has(host))
          observe(previous, saved, checked && !matches ? { state: 'unverified' } : status)
        }
        return saved
      })
    }
  }
}
