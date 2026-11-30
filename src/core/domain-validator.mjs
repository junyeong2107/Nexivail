const IP_V4 = /^(?:\d+\.){3}\d+$/
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const MAX_HOST_LENGTH = 253
const MAX_LIST_ENTRIES = 200
// 각 호스트의 끝점과 윈도우 줄바꿈(CRLF)도 입력 한도에 포함한다.
export const MAX_DOMAIN_LIST_LENGTH = MAX_LIST_ENTRIES * (MAX_HOST_LENGTH + 3)

export function normalizeWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return { status: 'unavailable' }
  const input = rawUrl.trim()
  if (/[\u0000-\u0020\u007f]/.test(input)) return { status: 'invalid' }

  let url
  try {
    url = new URL(input)
  } catch {
    return { status: 'invalid' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { status: 'unsupported' }
  // 브라우저 파서가 암묵적으로 고치는 웹 스킴·권한 구분자는 입력 검증에서 거부한다.
  if (!/^https?:\/\/[^/?#\\]+/i.test(input) || input.split(/[?#]/, 1)[0].includes('\\')) {
    return { status: 'invalid' }
  }

  const hostname = url.hostname.replace(/\.$/, '')
  const isIp = IP_V4.test(hostname) || hostname.startsWith('[')
  if (!isIp && (hostname.length > MAX_HOST_LENGTH || !hostname.split('.').every(label => DNS_LABEL.test(label)))) {
    return { status: 'invalid' }
  }
  return { status: 'ok', url, hostname, isIp }
}

export function normalizeDomainList(text) {
  if (typeof text !== 'string' || text.length > MAX_DOMAIN_LIST_LENGTH) throw new TypeError('Invalid domain list')
  const lines = text.split(/\r\n|\n|\r/).map(line => line.trim()).filter(Boolean)
  if (lines.length > MAX_LIST_ENTRIES) throw new TypeError('Too many domains')

  const hosts = new Set()
  for (const line of lines) {
    if (!/^(?:\[[a-f0-9:.]+\]|[^\s:/?#@\\%*[\]]+)$/i.test(line)) throw new TypeError('Host name required')
    const parsed = normalizeWebUrl(`https://${line}/`)
    if (parsed.status !== 'ok' || (!parsed.isIp && parsed.hostname !== 'localhost' && !parsed.hostname.includes('.'))) {
      throw new TypeError('Invalid host name')
    }
    hosts.add(parsed.hostname)
  }
  return [...hosts]
}

function isLocalIpv4(address) {
  const [first, second] = address.split('.').map(Number)
  return first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second < 32) ||
    (first === 192 && second === 168)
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
