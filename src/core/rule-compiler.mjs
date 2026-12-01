import {
  PROTECTION_RULE_ID_START, PROTECTION_RULE_ID_COUNT, PROTECTION_RULE_PRIORITY, WEB_RESOURCE_TYPES
} from '../rules/protection-policy.mjs'

function hostSlot(hostname) {
  let hash = 2166136261
  for (let index = 0; index < hostname.length; index++) {
    hash = Math.imul(hash ^ hostname.charCodeAt(index), 16777619)
  }
  return (hash >>> 0) % PROTECTION_RULE_ID_COUNT
}

function exactHostCondition(hostname) {
  let hostPattern
  const condition = { resourceTypes: WEB_RESOURCE_TYPES }
  if (hostname.length <= 63) {
    hostPattern = hostname.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')
  } else {
    // 긴 리터럴은 Chrome의 RE2 메모리 한도를 넘을 수 있다. 접미사 조건과 라벨 개수를 함께 확인한다.
    // 요청 호스트에 라벨이 하나라도 추가되면 정규식이 일치하지 않는다.
    condition.requestDomains = [hostname]
    const labels = hostname.split('.').length
    hostPattern = '(?:[a-z0-9-]+\\.){' + (labels - 1) + '}[a-z0-9-]+'
  }
  const optionalFinalDot = hostname.startsWith('[') ? '' : '\\.?'
  // 호스트 앞뒤 경계를 고정해 하위 도메인과 경로 안의 문자열은 차단하지 않는다.
  condition.regexFilter = '^https?://(?:[^/?#@]*@)?' + hostPattern + optionalFinalDot + '(?::[0-9]+)?(?:[/?#]|$)'
  return condition
}

// 각 입력은 브라우저 URL 파서로 정규화하고 검증한 정확 호스트 목록이다.
export function selectProtectionHosts(blocked, exceptions, known, limit) {
  // 예외는 자신의 차단 후보만 제외한다. 다른 기능을 해제할 DNR allow 규칙은 만들지 않는다.
  const hosts = new Set()
  const capacity = Math.max(0, Math.min(limit, PROTECTION_RULE_ID_COUNT))
  for (const source of [blocked, known]) {
    for (const host of source) {
      if (!exceptions.has(host)) hosts.add(host)
      if (hosts.size > capacity) return null
    }
  }
  return [...hosts].sort()
}

export function compileProtectionRules(hosts) {
  const used = new Set()
  return hosts.map(hostname => {
    // 입력 순서와 관계없이 동일한 충돌 해결 결과를 얻는다.
    let slot = hostSlot(hostname)
    while (used.has(slot)) slot = (slot + 1) % PROTECTION_RULE_ID_COUNT
    used.add(slot)
    return {
      id: PROTECTION_RULE_ID_START + slot,
      priority: PROTECTION_RULE_PRIORITY,
      action: { type: 'block' },
      condition: exactHostCondition(hostname)
    }
  })
}
