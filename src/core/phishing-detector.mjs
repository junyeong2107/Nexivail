import { protectedBrands } from '../rules/domain-catalog.mjs'
import { decodeLabel, unicodeSkeleton } from './idn.mjs'

const AUTH_WORD = /(?:^|[^\p{L}\p{N}])(?:login|log-in|signin|sign-in|verify|verification|password|recover|recovery|reset|authenticate|account|payment|payments|billing|checkout|로그인|인증|복구|결제)(?:$|[^\p{L}\p{N}])/iu
const ASCII_LOOKALIKES = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's' }
const BRAND_RULE_POINTS = { embedded: 45, unicode: 45, auth: 45, typo: 30, path: 25 }
const BRAND_RULE_ORDER = Object.keys(BRAND_RULE_POINTS)

function underDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`)
}

function differsByOneEdit(label, brand) {
  if (!/^[a-z0-9]+$/.test(label) || label === brand || Math.abs(label.length - brand.length) > 1) return false
  let offset = 0
  while (label[offset] === brand[offset]) offset++
  if (label.length === brand.length) return label.slice(offset + 1) === brand.slice(offset + 1)
  const [shorter, longer] = label.length < brand.length ? [label, brand] : [brand, label]
  return shorter.slice(offset) === longer.slice(offset + 1)
}

function brandReason(brand, hostname, words, authContext, registrableLabel, pathHost) {
  if (brand.domains.some(domain => underDomain(hostname, domain))) return null
  if (brand.domains.some(domain => `.${hostname}.`.includes(`.${domain}.`))) return 'embedded'
  if (words.some(({ word, skeleton }) => skeleton === brand.token && word !== skeleton)) return 'unicode'
  if (!authContext) return null
  if (words.some(({ skeleton }) =>
    skeleton.replace(/[01345]/g, digit => ASCII_LOOKALIKES[digit]) === brand.token)) return 'auth'
  // 흔한 철자 유사성은 등록 도메인의 라벨과 인증 문맥이 모두 맞을 때만 사용한다.
  if (registrableLabel && differsByOneEdit(registrableLabel, brand.token)) return 'typo'
  if (pathHost && brand.domains.some(domain => underDomain(pathHost, domain))) return 'path'
  return null
}

function imitateBrand(hostname, labels, authContext, registrableLabel, pathHost) {
  const words = labels.flatMap(label => label.split('-')).map(word => ({
    word,
    skeleton: unicodeSkeleton(word)
  }))
  const candidates = protectedBrands.flatMap(brand => {
    const reason = brandReason(brand, hostname, words, authContext, registrableLabel, pathHost)
    return reason ? [{ brand: brand.name, reason, points: BRAND_RULE_POINTS[reason] }] : []
  })
  // 카탈로그 순서와 관계없이 가장 강한 사칭 근거 하나를 선택한다.
  candidates.sort((a, b) => b.points - a.points || BRAND_RULE_ORDER.indexOf(a.reason) - BRAND_RULE_ORDER.indexOf(b.reason))
  return candidates[0] ?? null
}

export function findPhishingContext({ hostname, isIp }, boundary, { decodedPath, punctuation }) {
  const hostLabels = isIp ? [] : hostname.split('.')
  // 공유 호스팅의 공개 접미사는 등록자가 정한 브랜드 이름처럼 비교하지 않는다.
  const names = boundary ? hostLabels.slice(0, -boundary.publicSuffix.split('.').length) : hostLabels
  const labels = names.map(decodeLabel)
  const authHost = labels.some(label => AUTH_WORD.test(label))
  const authContext = authHost || AUTH_WORD.test(decodedPath)
  // 경로 앞부분의 도메인 형태를 실제 호스트와 혼동할 수 있는지 점검한다.
  const pathHost = decodedPath.match(/^\/+(?:https?:\/+)?([a-z0-9.-]+)(?=[/:@?#]|$)/i)?.[1]?.replace(/\.$/, '').toLowerCase()
  const deepSubdomains = (boundary?.subdomainDepth ?? 0) >= 4
  // 깊이와 하이픈 개수는 인증 문맥과 함께 나타날 때 더 높은 구조 점수를 적용한다.
  const deceptiveHost = authHost && (deepSubdomains || (!boundary && labels.length >= 6) || labels.some(label =>
    AUTH_WORD.test(label) && label.split('-').length >= 3))

  const unusualPunctuation = labels.some(label => label.split('-').length >= 5) || (authContext && punctuation >= 8)
  const registrableLabel = boundary?.registrableDomain?.split('.')[0]
  return {
    labels, authContext, deceptiveHost, deepSubdomains, unusualPunctuation,
    imitation: imitateBrand(hostname, labels, authContext, registrableLabel, pathHost)
  }
}
