import { protectedBrands } from '../rules/domain-catalog.mjs'
import { decodeLabel, unicodeSkeleton } from './idn.mjs'

const AUTH_WORD = /(?:^|[^a-z0-9])(?:login|log-in|signin|sign-in|verify|verification|password|recover|recovery|reset|authenticate)(?:$|[^a-z0-9])/i
const ASCII_LOOKALIKES = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's' }

function containsAuthPath(pathname) {
  // 쿼리와 프래그먼트는 검사하지 않으며 경로를 결과에 포함하지 않는다.
  return pathname.slice(0, 4096).split('/').some(segment => {
    try {
      return AUTH_WORD.test(decodeURIComponent(segment))
    } catch {
      return AUTH_WORD.test(segment)
    }
  })
}

function imitateBrand(hostname, labels, authContext) {
  const words = labels.flatMap(label => label.split('-')).map(word => ({
    word,
    skeleton: unicodeSkeleton(word)
  }))
  for (const brand of protectedBrands) {
    if (brand.domains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))) continue
    const embeddedOfficialHost = brand.domains.some(domain => `.${hostname}.`.includes(`.${domain}.`))
    if (embeddedOfficialHost) return { brand: brand.name, reason: 'embedded' }
    if (words.some(({ word, skeleton }) => skeleton === brand.token && word !== skeleton)) {
      return { brand: brand.name, reason: 'unicode' }
    }
    if (authContext && words.some(({ skeleton }) =>
      skeleton.replace(/[01345]/g, digit => ASCII_LOOKALIKES[digit]) === brand.token)) {
      return { brand: brand.name, reason: 'auth' }
    }
  }
  return null
}

export function findPhishingContext({ hostname, isIp, url }) {
  const labels = isIp ? [] : hostname.split('.').map(decodeLabel)
  const authHost = labels.some(label => AUTH_WORD.test(label))
  const authContext = authHost || containsAuthPath(url.pathname)
  // 깊이 또는 하이픈 개수만으로는 점수를 주지 않는다.
  const deceptiveHost = authHost && (labels.length >= 6 || labels.some(label =>
    AUTH_WORD.test(label) && label.split('-').length >= 3))

  return { labels, authContext, deceptiveHost, imitation: imitateBrand(hostname, labels, authContext) }
}
