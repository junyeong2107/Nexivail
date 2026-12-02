import { getDomainBoundary } from './domain-boundary.mjs'
import { normalizeWebUrl } from './domain-validator.mjs'

const limits = new Set(['domLimit', 'formLimit', 'controlLimit', 'submitLimit', 'attributeLimit',
  'routeLimit', 'invalidTarget', 'unsupportedTarget', 'dialog'])
const areas = new Set(['frames', 'shadow', 'embedded', 'unassociated'])
const resultKeys = ['forms', 'sensitive', 'routes', 'limits', 'areas']
const routeKeys = ['scheme', 'hostname', 'sameOrigin', 'method', 'sensitive', 'password', 'userInfo']
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const validCodes = (values, allowed) => Array.isArray(values) && values.length <= allowed.size &&
  values.every(value => allowed.has(value))
const validScheme = scheme => scheme === 'http' || scheme === 'https'

function validateRoute(route, page) {
  if (!shape(route, routeKeys) || !validScheme(route.scheme) ||
      (route.method !== 'get' && route.method !== 'post') || typeof route.hostname !== 'string' ||
      route.hostname.length > 253 || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])$/.test(route.hostname) ||
      !['sameOrigin', 'sensitive', 'password', 'userInfo'].every(key => typeof route[key] === 'boolean') ||
      (route.password && !route.sensitive)) return false
  const parsed = normalizeWebUrl(`${route.scheme}://${route.hostname}/`)
  return parsed.status === 'ok' && parsed.hostname === route.hostname &&
    (!route.sameOrigin || (route.hostname === page.hostname && route.scheme === page.scheme))
}

export function analyzePrivacy(page, result) {
  if (!shape(result, resultKeys) || !Number.isInteger(result.forms) || result.forms < 0 || result.forms > 100 ||
      typeof result.sensitive !== 'boolean' || !Array.isArray(result.routes) || result.routes.length > 20 ||
      (!result.forms && result.routes.length) || !validCodes(result.limits, limits) || !validCodes(result.areas, areas) ||
      !result.routes.every(route => validateRoute(route, page) && (!route.sensitive || result.sensitive)) ||
      JSON.stringify(result).length > 8_192) return { status: 'failed' }

  const findings = new Set()
  const missing = new Set(result.limits)
  const pageDomain = getDomainBoundary(page.hostname)?.registrableDomain
  if (page.scheme === 'http' && result.sensitive) {
    const loopback = /^(?:127\.|\[::1\]$|\[::ffff:7f[\da-f]{2}:[\da-f]+\]$)/.test(page.hostname) ||
      page.hostname === 'localhost' || page.hostname.endsWith('.localhost')
    findings.add(loopback ? 'localHttpInput' : 'httpInput')
  }
  for (const route of result.routes) {
    if (page.scheme === 'https' && route.scheme === 'http') findings.add('httpDestination')
    if (route.sensitive && route.method === 'get') findings.add('sensitiveGet')
    if (route.userInfo) findings.add('userInfoTarget')
    if (route.sameOrigin) continue
    if (route.hostname === page.hostname) {
      findings.add('otherOrigin')
      continue
    }
    const destination = getDomainBoundary(route.hostname)?.registrableDomain
    if (!pageDomain || !destination) missing.add('unknownBoundary')
    else findings.add(pageDomain === destination ? 'otherOrigin' : 'externalDomain')
  }
  // 팝업에는 호스트나 URL 대신 중복 제거한 근거 코드만 전달한다.
  return { status: missing.size || result.areas.length ? 'partial' : 'complete', forms: result.forms,
    signals: [...findings], limits: [...missing], areas: [...new Set(result.areas)] }
}
