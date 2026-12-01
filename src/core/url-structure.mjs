import { isLocalIp } from './domain-validator.mjs'

const LONG_URL_LENGTH = 2048
const PATH_SCAN_LIMIT = 4096
const COMMON_PORTS = { 'http:': '8080', 'https:': '8443' }

function decodeSegment(segment) {
  try {
    return { text: decodeURIComponent(segment), malformed: false }
  } catch {
    return { text: segment, malformed: true }
  }
}

export function inspectUrlStructure({ url, hostname, isIp, inputLength }) {
  const path = url.pathname.slice(0, PATH_SCAN_LIMIT)
  const pathLimited = url.pathname.length > PATH_SCAN_LIMIT
  // 쿼리·프래그먼트는 검사하지 않고 경로는 세그먼트마다 최대 두 번만 디코딩한다.
  const nested = /%25[\da-f]{2}/i.test(path)
  const decoded = path.split('/').map(segment => {
    const first = decodeSegment(segment)
    return nested && !first.malformed && /%[\da-f]{2}/i.test(first.text) ? decodeSegment(first.text) : first
  })
  const decodedPath = decoded.map(({ text }) => text).join('/')
  const encodedDelimiters = path.match(/%(?:2f|3f|23|40|3a|5c)/gi)?.length ?? 0
  // 한도 경계에서 잘린 이스케이프만 제외하고 앞서 드러난 오류는 유지한다.
  const completeEscapes = pathLimited ? path.replace(/%[\da-f]?$/i, '') : path
  const malformed = /%(?![\da-f]{2})/i.test(completeEscapes) ||
    (pathLimited ? decoded.slice(0, -1) : decoded).some(segment => segment.malformed)
  const punctuation = decodedPath.match(/[!$&'()*+,;=:@]/g)?.length ?? 0
  const local = hostname === 'localhost' || hostname.endsWith('.localhost') || (isIp && isLocalIp(hostname))
  return {
    decodedPath,
    pathLimited,
    longUrl: inputLength > LONG_URL_LENGTH,
    punctuation,
    unusualPort: Boolean(url.port && !local && url.port !== COMMON_PORTS[url.protocol]),
    encoding: nested ? 'nestedEncoding'
      : malformed ? 'malformedEncoding'
      : encodedDelimiters >= 2 ? 'encodedDelimiters' : null
  }
}
