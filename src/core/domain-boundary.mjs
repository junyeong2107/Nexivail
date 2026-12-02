import { exact, exception, wildcard } from '../rules/public-suffix-rules.mjs'

let rules

function loadRules() {
  // 전처리한 ASCII 규칙을 최초 DNS 검사에서만 조회용 Set으로 만든다.
  return {
    exact: new Set(exact.split('\n')),
    wildcard: new Set(wildcard.split('\n')),
    exception: new Set(exception.split('\n'))
  }
}

export function getDomainBoundary(hostname) {
  rules ??= loadRules()
  const labels = hostname.split('.')
  let suffixSize = 0
  let start = 0
  // ICANN과 PRIVATE를 함께 적용한다. 예외는 와일드카드보다 우선한다.
  for (let offset = 0; offset < labels.length; offset++) {
    // 접미사 후보마다 라벨 배열을 새로 만들지 않고 원래 호스트에서 비교한다.
    const suffix = hostname.slice(start)
    start += labels[offset].length + 1
    const size = labels.length - offset
    if (rules.exception.has(suffix)) {
      suffixSize = size - 1
      break
    }
    if (rules.exact.has(suffix)) suffixSize = Math.max(suffixSize, size)
    if (offset > 0 && rules.wildcard.has(suffix)) suffixSize = Math.max(suffixSize, size + 1)
  }

  // 목록에 없는 접미사나 접미사 자체에는 등록 도메인을 추정하지 않는다.
  if (!suffixSize) return null
  return {
    publicSuffix: labels.slice(-suffixSize).join('.'),
    registrableDomain: suffixSize < labels.length ? labels.slice(-suffixSize - 1).join('.') : null,
    subdomainDepth: Math.max(0, labels.length - suffixSize - 1)
  }
}

export const isPublicSuffix = hostname => getDomainBoundary(hostname)?.registrableDomain === null
