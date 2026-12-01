import { publicSuffixList } from '../rules/public-suffix-list.mjs'

let rules

function loadRules() {
  const compiled = { exact: new Set(), wildcard: new Set(), exception: new Set() }
  for (const line of publicSuffixList.split('\n')) {
    const rule = line.trim().split(/\s/, 1)[0]
    if (!rule || rule.startsWith('//')) continue
    const type = rule.startsWith('!') ? 'exception' : rule.startsWith('*.') ? 'wildcard' : 'exact'
    const name = rule.replace(/^(?:!|\*\.)/, '')
    const asciiName = /^[a-z0-9.-]+$/.test(name) ? name : new URL(`https://${name}/`).hostname
    compiled[type].add(asciiName)
  }
  return compiled
}

export function getDomainBoundary(hostname) {
  rules ??= loadRules()
  const labels = hostname.split('.')
  let suffixSize = 0
  // ICANN과 PRIVATE를 함께 적용한다. 예외는 와일드카드보다 우선한다.
  for (let offset = 0; offset < labels.length; offset++) {
    const suffix = labels.slice(offset).join('.')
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
