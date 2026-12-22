const IP_V4 = /^(?:\d+\.){3}\d+$/
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const MAX_HOST_LENGTH = 253
export const MAX_LIST_ENTRIES = 200
// 각 호스트의 끝점과 윈도우 줄바꿈(CRLF)도 입력 한도에 포함한다.
export const MAX_DOMAIN_LIST_LENGTH = MAX_LIST_ENTRIES * (MAX_HOST_LENGTH + 3)

export function normalizeWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { status: 'unavailable' }
  const input = rawUrl.trim()
  if (!input) return { status: 'unavailable' }
  if (/[\u0000-\u0020\u007f]/.test(input)) return { status: 'invalid' }

  let url
  try {
    url = new URL(input)
  } catch {
    return { status: 'invalid' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { status: 'unsupported' }
  // 브라우저 파서가 암묵적으로 고치는 웹 스킴·권한 구분자는 입력 검증에서 거부한다.
  if (!/^https?:\/\/[^/?#\\]+/i.test(input)) return { status: 'invalid' }
  const backslash = input.indexOf('\\')
  if (backslash !== -1) {
    // 주소 전체를 분할하지 않고 쿼리·프래그먼트 전의 역슬래시만 검사한다.
    const pathEnd = input.search(/[?#]/)
    if (pathEnd === -1 || backslash < pathEnd) return { status: 'invalid' }
  }

  const hostname = url.hostname.replace(/\.$/, '')
  const isIp = IP_V4.test(hostname) || hostname.startsWith('[')
  if (!isIp && (hostname.length > MAX_HOST_LENGTH || !hostname.split('.').every(label => DNS_LABEL.test(label)))) {
    return { status: 'invalid' }
  }
  return { status: 'ok', url, hostname, isIp, inputLength: input.length }
}

function normalizeListHost(input) {
  if (typeof input !== 'string') return null
  const host = input.trim()
  if (!/^(?:\[[a-f0-9:.]+\]|[^\s:/?#@\\%*[\]]+)$/i.test(host)) return null
  const parsed = normalizeWebUrl(`https://${host}/`)
  if (parsed.status !== 'ok' || (!parsed.isIp && parsed.hostname !== 'localhost' && !parsed.hostname.includes('.'))) return null
  return parsed.hostname
}

export function normalizeDomainList(text, limit = MAX_LIST_ENTRIES) {
  if (typeof text !== 'string' || text.length > limit * (MAX_HOST_LENGTH + 3)) throw new TypeError('Invalid domain list')
  const lines = []
  // 빈 줄 배열을 만들지 않고 유효성 검사 전 최대 항목 수부터 확인한다.
  for (const [line] of text.matchAll(/\S[^\r\n]*/g)) {
    if (lines.length === limit) throw new TypeError('Too many domains')
    lines.push(line.trimEnd())
  }

  const hosts = new Set()
  for (const line of lines) {
    const hostname = normalizeListHost(line)
    if (!hostname) throw new TypeError('Invalid host name')
    hosts.add(hostname)
  }
  return [...hosts]
}

export function normalizeDomainEntries(values, limit = Infinity) {
  // 호출자가 생략 가능한 입력인지, 기존 설정에서 누락된 필수 키인지 판단할 수 있게 한다.
  if (values === undefined) return { domains: new Set(), partial: false, status: 'missing' }
  if (!Array.isArray(values)) return { domains: new Set(), partial: true, status: 'invalid' }

  const domains = new Set()
  let partial = values.length > limit
  // 저장 데이터의 잘못된 항목은 제외하고 유효한 호스트 일치는 유지한다.
  for (let i = 0; i < Math.min(values.length, limit); i++) {
    const value = values[i]
    const hostname = typeof value === 'string' && value.length <= MAX_DOMAIN_LIST_LENGTH
      ? normalizeListHost(value) : null
    if (hostname) domains.add(hostname)
    else partial = true
  }
  return { domains, partial, status: partial ? 'partial' : 'valid' }
}

function isLocalIpv4(address) {
  const [first, second] = address.split('.').map(Number)
  return first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second < 32) ||
    (first === 192 && second === 168)
}

export function isLoopbackIp(hostname) {
  // URL에서 정규화한 IPv4와 IPv4 매핑 IPv6만 127/8로 판정한다.
  if (hostname.startsWith('127.') && IP_V4.test(hostname)) {
    return hostname.split('.').every(octet => Number(octet) <= 255 && String(Number(octet)) === octet)
  }
  return hostname === '[::1]' || /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(hostname)
}

export function isLocalIp(hostname) {
  if (IP_V4.test(hostname)) return isLocalIpv4(hostname)
  // URL 파서는 IPv4 매핑 IPv6 주소를 16진수 두 그룹으로 정규화한다.
  const mapped = hostname.match(/^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/)
  if (mapped) {
    const [high, low] = mapped.slice(1).map(group => Number.parseInt(group, 16))
    return isLocalIpv4([high >> 8, high & 255, low >> 8, low & 255].join('.'))
  }
  return hostname === '[::]' || hostname === '[::1]' || /^\[(?:f[cd][a-f0-9]{2}|fe[89ab][a-f0-9]|ff[a-f0-9]{2}):/.test(hostname)
}
