export function analyzeUrl(rawUrl, showHostSignals = true) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return { status: 'unavailable' }

  let url
  try {
    url = new URL(rawUrl)
  } catch {
    return { status: 'invalid' }
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { status: 'unsupported' }

  const signals = []
  if (url.protocol === 'http:') signals.push('http')
  // URL 사용자 정보는 유무만 검사하며 실제 값은 반환하지 않는다.
  if (url.username || url.password) signals.push('userInfo')
  if (showHostSignals) {
    // URL 파서가 IPv4 및 국제화 도메인의 표기를 정규화한다.
    if (/^(?:\d+\.){3}\d+$/.test(url.hostname) || url.hostname.startsWith('[')) signals.push('ipHost')
    if (url.hostname.split('.').some(label => label.startsWith('xn--'))) signals.push('punycodeHost')
  }

  return { status: 'ok', hostname: url.hostname, scheme: url.protocol.slice(0, -1), signals }
}
