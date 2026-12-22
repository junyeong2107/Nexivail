import { getDomainBoundary } from './domain-boundary.mjs'
import { isLocalIp, isLoopbackIp, normalizeWebUrl } from './domain-validator.mjs'
import {
  ACTIVE_DOWNLOAD_KINDS, CHROME_DOWNLOAD_DANGER, DOCUMENT_FORMATS,
  FORMATS_BY_EXTENSION, FORMATS_BY_MIME, KINDS_BY_EXTENSION, MACRO_MIME_TYPES, ZIP_CONTAINER_EXTENSIONS
} from '../rules/download-policy.mjs'

const MAX_FILENAME_LENGTH = 4096
const MAX_URL_LENGTH = 8192
const MAX_MIME_LENGTH = 256
const INVISIBLE_FILENAME_CONTROL = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u
const MIME_TYPE = /^[!#$%&'*+.^_`|~\w-]+\/[!#$%&'*+.^_`|~\w-]+$/
const MODERATE_SIGNALS = new Set(['activeMime', 'mimeMismatch', 'httpDownload', 'downgrade', 'publicIpHost', 'deserialization'])

function checkedString(value, limit) {
  return typeof value === 'string' && value.length > 0 && value.length <= limit ? value : null
}

function readFilename(value, signals) {
  const filename = checkedString(value, MAX_FILENAME_LENGTH)
  if (!filename || filename.includes('\0')) return null
  // 폴더 이름을 제외하고 Windows가 제거할 수 있는 끝 점과 공백 뒤의 확장자를 확인한다.
  const start = Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) + 1
  // 긴 점 연속 구간이 파일명 중간에 있어도 끝에서 한 번만 탐색한다.
  let end = filename.length
  while (end > start && (filename[end - 1] === '.' || filename[end - 1] === ' ')) end--
  const basename = filename.slice(start, end)
  if (!basename.trim()) return null
  if (INVISIBLE_FILENAME_CONTROL.test(basename)) signals.push('bidiFilename')

  const lastDot = basename.lastIndexOf('.')
  const extension = lastDot < 0 ? '' : basename.slice(lastDot + 1).toLowerCase()
  const format = FORMATS_BY_EXTENSION.get(extension)
  const kind = KINDS_BY_EXTENSION.get(extension) ??
    (DOCUMENT_FORMATS.has(format) ? 'document' : 'other')

  if (ACTIVE_DOWNLOAD_KINDS.has(kind)) {
    signals.push(kind)
    const precedingDot = basename.lastIndexOf('.', lastDot - 1)
    if (lastDot > 0 && precedingDot >= 0) {
      const precedingExtension = basename.slice(precedingDot + 1, lastDot).toLowerCase()
      const precedingKind = KINDS_BY_EXTENSION.get(precedingExtension)
      if (FORMATS_BY_EXTENSION.has(precedingExtension) || precedingKind === 'archive' ||
          precedingKind === 'model' || precedingKind === 'serialized' || precedingKind === 'checkpoint') {
        signals.push('doubleExtension')
      }
    }
  }
  return { extension, format, kind }
}

function readMime(value) {
  const mime = checkedString(value, MAX_MIME_LENGTH)
  if (!mime) return null
  const type = mime.split(';', 1)[0].trim().toLowerCase()
  if (!MIME_TYPE.test(type)) return null
  if (type === 'application/octet-stream' || type === 'binary/octet-stream') return { type }
  const format = FORMATS_BY_MIME.get(type)
  return format ? { type, format, active: ACTIVE_DOWNLOAD_KINDS.has(format) || MACRO_MIME_TYPES.has(type) } : null
}

function contradictsMime(file, mime) {
  if (!file || !mime?.format) return false
  const { type, format } = mime
  if (type === 'text/plain' && ['script', 'shortcut'].includes(file.kind)) return false
  if (format === 'archive' && (type === 'application/zip' || type === 'application/x-zip-compressed') &&
      ZIP_CONTAINER_EXTENSIONS.has(file.extension)) return false
  const expected = file.format ?? (file.kind === 'other' ? null : file.kind)
  return Boolean(expected && expected !== format)
}

function readUrl(value) {
  const parsed = normalizeWebUrl(checkedString(value, MAX_URL_LENGTH))
  if (parsed.status !== 'ok') return null
  const { url, hostname, isIp } = parsed
  return { origin: url.origin, protocol: url.protocol, hostname, isIp }
}

function siteOf({ hostname, isIp }) {
  return isIp ? hostname : getDomainBoundary(hostname)?.registrableDomain
}

const publicIp = endpoint => endpoint?.isIp && !isLocalIp(endpoint.hostname)
function loopback(endpoint) {
  if (!endpoint) return false
  const { hostname, isIp } = endpoint
  return isIp ? isLoopbackIp(hostname) : hostname === 'localhost' || hostname.endsWith('.localhost')
}

function inspectOrigins(source, target, signals) {
  if (source?.protocol === 'http:' || target?.protocol === 'http:') signals.push('httpDownload')
  if (source?.protocol === 'https:' && target?.protocol === 'http:') signals.push('downgrade')
  // 호스트 신호는 포트나 스킴과 무관하므로 같은 호스트는 한 번만 확인한다.
  const distinctTarget = target?.hostname === source?.hostname ? null : target
  if (publicIp(source) || publicIp(distinctTarget)) signals.push('publicIpHost')
  if (loopback(source) || loopback(distinctTarget)) signals.push('loopbackHost')
  if (!source || !target) return false
  if (source.origin === target.origin) return true
  if (source.hostname === target.hostname) {
    signals.push('originChanged')
    return true
  }

  // 등록 경계가 확인된 경우에만 사이트 간 이동으로 표시한다.
  const sourceSite = siteOf(source)
  const targetSite = siteOf(target)
  if (sourceSite && targetSite && sourceSite !== targetSite) signals.push('crossSiteRedirect')
  else signals.push('originChanged')
  return Boolean(sourceSite && targetSite)
}

function riskLevel(kind, partial, signals) {
  const active = ACTIVE_DOWNLOAD_KINDS.has(kind)
  if (signals.includes('doubleExtension') || signals.includes('bidiFilename') ||
      (active && (signals.includes('mimeMismatch') || signals.includes('downgrade')))) return 'high'
  if (active || signals.some(signal => MODERATE_SIGNALS.has(signal))) return 'moderate'
  return partial ? 'unavailable' : 'low'
}

export function analyzeDownload(item) {
  // 원시 메타데이터는 지역 변수에만 사용하고 정해진 코드만 반환한다.
  const signals = []
  const file = readFilename(item?.filename, signals)
  const kind = file?.kind ?? 'unknown'
  if (kind === 'serialized' || kind === 'checkpoint') signals.push('deserialization')
  const mime = readMime(item?.mime)
  // 확장자에서 판단할 수 없는 실행 가능 유형은 보고된 MIME 신호로만 표시한다.
  if (contradictsMime(file, mime)) signals.push('mimeMismatch')
  else if (mime?.active && !ACTIVE_DOWNLOAD_KINDS.has(kind)) signals.push('activeMime')
  const { url, finalUrl } = item ?? {}
  const source = readUrl(url)
  // 한 항목에서 동일한 URL을 다시 정규화할 필요가 없다.
  const target = url === finalUrl ? source : readUrl(finalUrl)
  const originsChecked = inspectOrigins(source, target, signals)
  const chrome = CHROME_DOWNLOAD_DANGER.get(checkedString(item?.danger, 48)) ?? 'unknown'
  // Chrome 경고와 파일 메타데이터에 기반한 의심 신호는 독립적으로 표시한다.
  const localPartial = !file || !mime || !originsChecked || item?.state !== 'complete'
  const partial = localPartial || chrome === 'unknown' || chrome === 'pending'
  return { kind, chrome, level: riskLevel(kind, localPartial, signals), partial, signals }
}
