import { isLocalIp } from './domain-validator.mjs'

const LONG_URL_LENGTH = 2048
const PATH_SCAN_LIMIT = 4096
const COMMON_PORTS = { 'http:': '8080', 'https:': '8443' }
const PERCENT_BYTE = /^%[\da-f]{2}$/i

function decodeTruncatedTail(segment) {
  // 한도 경계에서 잘린 이스케이프만 제외하고 앞서 드러난 오류는 유지한다.
  const complete = segment.replace(/%[\da-f]?$/i, '')
  const hasPartialByte = segment.length - complete.length === 2
  let tail = complete.length
  while (tail >= 3 && PERCENT_BYTE.test(complete.slice(tail - 3, tail))) tail -= 3
  if (tail === segment.length) return null

  try {
    const prefix = decodeURIComponent(complete.slice(0, tail))
    if (tail === complete.length && !hasPartialByte) return prefix
    const bytes = new Uint8Array((complete.length - tail) / 3)
    for (let i = 0; i < bytes.length; i++) {
      const offset = tail + i * 3
      bytes[i] = Number.parseInt(complete.slice(offset + 1, offset + 3), 16)
    }
    // 마지막 바이트 묶음에서 아직 끝나지 않은 UTF-8 문자만 보류한다.
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    const suffix = decoder.decode(bytes, { stream: true })
    if (hasPartialByte) {
      // 연속 바이트의 허용 범위는 상위 4비트 경계에 맞는다. 시작 바이트 C0·C1 대신 C2를 검사한다.
      const highNibble = Number.parseInt(segment.at(-1), 16)
      const representative = highNibble === 0xc ? 0xc2 : highNibble << 4
      // 이어질 수 있는지만 확인하고 가상의 바이트는 검사 결과 문자열에 넣지 않는다.
      decoder.decode(Uint8Array.of(representative), { stream: true })
    }
    return prefix + suffix
  } catch {
    return null
  }
}

function decodeSegment(segment, mayBeTruncated) {
  try {
    return { text: decodeURIComponent(segment), malformed: false }
  } catch {
    const recovered = mayBeTruncated ? decodeTruncatedTail(segment) : null
    return recovered === null
      ? { text: segment, malformed: true }
      : { text: recovered, malformed: false }
  }
}

function inspectPathEncoding(path, pathLimited) {
  // 쿼리·프래그먼트는 검사하지 않고 경로는 세그먼트마다 최대 두 번만 디코딩한다.
  const nested = /%25[\da-f]{2}/i.test(path)
  const segments = path.split('/')
  let malformed = false
  for (let index = 0; index < segments.length; index++) {
    const mayBeTruncated = pathLimited && index === segments.length - 1
    const first = decodeSegment(segments[index], mayBeTruncated)
    const result = nested && !first.malformed && /%[\da-f]{2}/i.test(first.text)
      ? decodeSegment(first.text, mayBeTruncated)
      : first
    segments[index] = result.text
    malformed ||= result.malformed
  }
  const encoding = nested ? 'nestedEncoding'
    : malformed ? 'malformedEncoding'
    : (path.match(/%(?:2f|3f|23|40|3a|5c)/gi)?.length ?? 0) >= 2 ? 'encodedDelimiters' : null
  return { decodedPath: segments.join('/'), encoding }
}

export function inspectUrlStructure({ url, hostname, isIp, inputLength }) {
  const pathname = url.pathname
  const path = pathname.slice(0, PATH_SCAN_LIMIT)
  const pathLimited = pathname.length > PATH_SCAN_LIMIT
  // 이스케이프가 없는 경로는 세그먼트 배열이나 디코딩이 필요 없다.
  const { decodedPath, encoding } = path.includes('%') ? inspectPathEncoding(path, pathLimited)
    : { decodedPath: path, encoding: null }
  const punctuation = decodedPath.match(/[!$&'()*+,;=:@]/g)?.length ?? 0
  const local = hostname === 'localhost' || hostname.endsWith('.localhost') || (isIp && isLocalIp(hostname))
  return {
    decodedPath,
    pathLimited,
    longUrl: inputLength > LONG_URL_LENGTH,
    punctuation,
    unusualPort: Boolean(url.port && !local && url.port !== COMMON_PORTS[url.protocol]),
    encoding
  }
}
