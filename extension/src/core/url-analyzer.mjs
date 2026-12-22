import { normalizeWebUrl } from './domain-validator.mjs'

export function analyzeUrl(rawUrl, showHostSignals = true) {
  return describeUrl(normalizeWebUrl(rawUrl), showHostSignals)
}

export function describeUrl(parsed, showHostSignals) {
  if (parsed.status !== 'ok') return { status: parsed.status }
  const { url, hostname, isIp } = parsed
  const signals = []
  if (url.protocol === 'http:') signals.push('http')
  // URL 사용자 정보는 유무만 검사하며 실제 값은 반환하지 않는다.
  if (url.username || url.password) signals.push('userInfo')
  if (showHostSignals) {
    // URL 파서가 IPv4 및 국제화 도메인의 표기를 정규화한다.
    if (isIp) signals.push('ipHost')
    if (hostname.split('.').some(label => label.startsWith('xn--'))) signals.push('punycodeHost')
  }

  return { status: 'ok', hostname, scheme: url.protocol.slice(0, -1), signals }
}
