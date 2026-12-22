import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { normalizeDomainEntries } from '../src/core/domain-validator.mjs'
import { FILTER_DATA_COMMIT, FILTER_PRIORITIES, FILTER_RESOURCE_TYPES, FILTER_WEB } from '../src/rules/filtering-policy.mjs'

const manifest = new URL('../vendor/easylist/snapshot.json', import.meta.url)
const target = new URL('../src/rules/', import.meta.url)
const documentType = new Set(['document', 'subdocument'])
const cosmeticType = new Set(['generichide', 'elemhide', 'specifichide', 'genericblock', 'popup', 'popunder'])
const anchoredHost = /^(?:\|\||\|?https?:\/\/)([a-z\d.-]+)(?=[/?:^|]|$)/i

function host(value) {
  const validated = normalizeDomainEntries([value])
  const normalized = validated.domains.values().next().value
  return normalized?.includes('.') && !/^\d+(?:\.\d+){3}$/.test(normalized) ? normalized : null
}

const under = (name, base) => name === base || name.endsWith('.' + base)
const lines = source => source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^[!\[]/.test(line))
const splitOptions = filter => filter.split(/\$(?=[^$]*$)/)
const resourceNames = {
  script: 'script', image: 'image', subdocument: 'sub_frame', xmlhttprequest: 'xmlhttprequest',
  ping: 'ping', beacon: 'ping', stylesheet: 'stylesheet', font: 'font', media: 'media', object: 'object',
  websocket: 'websocket', other: 'other'
}

function networkCondition(pattern, options, resourceTypes) {
  // Chrome 123에서 같은 의미로 표현할 수 있는 ASCII 주소 문법과 옵션만 허용한다.
  if (!/^[!-~]+$/.test(pattern) || /[#$\\]/.test(pattern) || /^\/.+\/$/.test(pattern) ||
      pattern.replace(/^\|{1,2}|\|$/g, '').includes('|')) return null
  const positive = new Set(), negative = new Set(), include = [], exclude = []
  const seen = new Set()
  for (const option of options) {
    const type = option.replace(/^~/, '')
    const key = type.split('=')[0]
    if (seen.has(key)) return null
    seen.add(key)
    if (Object.hasOwn(resourceNames, type)) {
      (option.startsWith('~') ? negative : positive).add(resourceNames[type])
    } else if (option.startsWith('domain=')) {
      for (const name of option.slice(7).split('|')) {
        const domain = host(name.replace(/^~/, ''))
        if (!domain) return null
        const domains = name.startsWith('~') ? exclude : include
        domains.push(domain)
      }
    } else if (option !== 'third-party' && option !== 'match-case') return null
  }
  // ABP의 더 구체적인 포함 조건을 DNR의 우선 제외로 바꾸면 허용 범위가 줄어든다.
  if (include.some(site => exclude.some(base => under(site, base)))) return null
  const types = resourceTypes.filter(type => (!positive.size || positive.has(type)) && !negative.has(type))
  if (!types.length) return false
  return { urlFilter: pattern, domainType: 'thirdParty', resourceTypes: types,
    ...(options.includes('match-case') ? { isUrlFilterCaseSensitive: true } : {}),
    ...(include.length ? { initiatorDomains: [...new Set(include)].sort() } : {}),
    ...(exclude.length ? { excludedInitiatorDomains: [...new Set(exclude)].sort() } : {}) }
}

export function convertRules(blockSources, exceptionSources, candidates, category, limit = 5_000) {
  const stats = { supported: 0, duplicate: 0, unsupported: 0, outsideSelection: 0, excluded: 0,
    exceptionIgnored: 0, exceptionScoped: 0, exceptionAnchored: 0, exceptionTranslated: 0, rules: 0 }
  const positive = new Set()
  const disabled = new Set()
  for (const source of blockSources) {
    for (const line of lines(source)) {
      const match = /^\|\|([^\s^$]+)\^(?:\$(third-party|badfilter|third-party,badfilter|badfilter,third-party))?$/.exec(line)
      const domain = match && host(match[1])
      if (!domain) {
        // 새 badfilter를 무시해서 원본에서 해제한 차단을 되살리지 않는다.
        const [pattern, optionText] = splitOptions(line)
        if (optionText?.split(',').includes('badfilter')) {
          const anchor = host(anchoredHost.exec(pattern)?.[1])
          if (!anchor) throw Error('Unscoped badfilter: ' + line)
          disabled.add(anchor)
        }
        stats.unsupported++
      } else if (match[2]?.includes('badfilter')) {
        disabled.add(domain)
        stats.unsupported++
      } else if (positive.has(domain)) {
        stats.duplicate++
      } else {
        positive.add(domain)
        stats.supported++
      }
    }
  }
  const approved = [...new Set(candidates.map(host))].sort()
  if (approved.includes(null)) throw Error('Invalid approved host')
  const origins = new Set()
  const backed = approved.filter(domain => {
    let matched = false
    for (let offset = 0; ; ) {
      const suffix = domain.slice(offset)
      if (positive.has(suffix)) {
        origins.add(suffix)
        matched = true
      }
      const dot = domain.indexOf('.', offset)
      if (dot < 0) return matched
      offset = dot + 1
    }
  })
  stats.outsideSelection = positive.size - origins.size
  if (backed.length !== approved.length) throw Error('Approved host has no upstream block: ' + approved.filter(domain => !backed.includes(domain)).join(', '))

  const excludedInitiators = new Set()
  const allowances = new Map()
  const resourceTypes = FILTER_RESOURCE_TYPES[category]
  for (const source of exceptionSources) {
    for (const line of lines(source)) {
      if (!line.startsWith('@@')) {
        const [pattern, optionText] = splitOptions(line)
        if (optionText?.split(',').includes('badfilter')) {
          const anchor = host(anchoredHost.exec(pattern)?.[1])
          if (!anchor) throw Error('Unscoped badfilter: ' + line)
          disabled.add(anchor)
        }
        continue
      }
      const [pattern, optionText] = splitOptions(line.slice(2))
      const options = optionText?.split(',') ?? []
      const initiators = options.find(option => option.startsWith('domain='))?.slice(7).split('|') ?? []
      const anchor = host(anchoredHost.exec(pattern)?.[1])
      const document = options.includes('document')

      // 2026-12-02 08:36:22 KST 기준은 일부 경로 예외를 개시 사이트 전체에 적용했다.
      // 같은 날 09:07~09:11 KST 수정에서 경로·요청 종류를 보존하고 카테고리 호스트로 한정했다.
      if (document && anchor && options.every(option => documentType.has(option)) && !/[\s$]/.test(pattern)) {
        allowances.set(line, { action: { type: 'allowAllRequests' }, condition: {
          urlFilter: pattern, resourceTypes: options.includes('subdocument') ? ['main_frame', 'sub_frame'] : ['main_frame']
        } })
      } else if (!document && (options.includes('~third-party') ||
          (options.some(option => cosmeticType.has(option)) && options.every(option =>
            cosmeticType.has(option) || option === 'third-party' || option.startsWith('domain='))))) {
        stats.exceptionIgnored++
      } else {
        const branches = anchor ? backed.filter(domain => under(domain, anchor) || under(anchor, domain)) : backed
        if (!document && !branches.length) {
          stats.exceptionIgnored++
          continue
        }
        const condition = document ? null : networkCondition(pattern, options, resourceTypes)
        if (condition) {
          allowances.set(line, { action: { type: 'allow' }, condition: { ...condition, requestDomains: branches } })
        } else if (condition === false) {
          stats.exceptionIgnored++
        } else if (anchor && !document) {
          disabled.add(anchor)
          stats.exceptionAnchored++
        } else if (!document && initiators.some(value => !value.startsWith('~'))) {
          for (const value of initiators.filter(name => !name.startsWith('~'))) {
            const domain = host(value)
            if (!domain) throw Error('Unsupported exception initiator: ' + line)
            excludedInitiators.add(domain)
          }
          stats.exceptionScoped++
        } else {
          throw Error('Unscoped exception cannot be preserved: ' + line)
        }
      }
    }
  }
  const disallowed = [...disabled]
  const allowed = backed.filter(candidate => !disallowed.some(domain => under(candidate, domain) || under(domain, candidate)))
  const active = new Set(allowed)
  stats.excluded = backed.length - allowed.length
  const exclusions = [...excludedInitiators].sort()
  const rules = allowed.length ? [{
    id: 1, priority: FILTER_PRIORITIES.block, action: { type: 'block' },
    condition: { ...FILTER_WEB, resourceTypes, requestDomains: allowed,
      ...(exclusions.length ? { excludedInitiatorDomains: exclusions } : {}) }
  }] : []
  for (const key of [...allowances.keys()].sort()) {
    const rule = allowances.get(key)
    if (rule.condition.requestDomains) {
      rule.condition.requestDomains = rule.condition.requestDomains.filter(domain => active.has(domain))
      if (!rule.condition.requestDomains.length) continue
    }
    rules.push({ id: rules.length + 1, priority: FILTER_PRIORITIES.upstreamException, ...rule })
    stats.exceptionTranslated++
  }
  stats.rules = rules.length
  if (rules.length > limit) throw Error('Static ruleset exceeds configured limit')
  if (allowed.length > 200 || exclusions.length > 200) throw Error('Too many domains in a grouped rule')
  return { rules, stats }
}

function generate(check) {
  const pin = JSON.parse(readFileSync(manifest, 'utf8'))
  if (pin.commit !== FILTER_DATA_COMMIT) throw Error('Dataset version does not match the runtime label')
  const load = path => {
    const bytes = readFileSync(new URL(path, manifest))
    if (createHash('sha256').update(bytes).digest('hex') !== pin.hashes[path]) throw Error('Source hash mismatch: ' + path)
    return bytes.toString('utf8')
  }
  const exceptions = pin.exceptions.map(path => [path, lines(load(path))])
  const [ads, trackers] = Object.values(pin.categories).map(data => data.hosts.map(host))
  if (ads.some(ad => trackers.some(tracker => under(ad, tracker) || under(tracker, ad)))) {
    throw Error('Category domains overlap')
  }
  const isDocumentException = line => line.startsWith('@@') && splitOptions(line)[1]?.split(',').includes('document')
  const documents = new Set(exceptions.flatMap(([, source]) => source.filter(isDocumentException)))
  if (documents.size !== pin.sharedDocumentExceptions.length ||
      !pin.sharedDocumentExceptions.every(line => documents.has(line))) throw Error('Review shared document exceptions')
  for (const [category, data] of Object.entries(pin.categories)) {
    // 문서 예외만 두 필터링 기능에 공통 적용한다. 네트워크 예외는 출처별로 관리한다.
    const categorySources = exceptions.filter(([path]) => path.startsWith('easyprivacy/') === (category === 'trackers'))
      .map(([, source]) => source.filter(line => !documents.has(line)).join('\n'))
    const { rules, stats } = convertRules(data.sources.map(load), [...categorySources, [...documents].join('\n')], data.hosts, category)
    if (!rules.some(rule => rule.action.type === 'block')) throw Error('No approved hosts remain for ' + category)
    const path = new URL(category === 'ads' ? 'ads-rules.json' : 'tracker-rules.json', target)
    const result = JSON.stringify(rules, null, 2) + '\n'
    if (check) {
      if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== result) throw Error('Generated rules differ: ' + category)
    } else writeFileSync(path, result)
    console.log(category, JSON.stringify(stats), rules[0].condition.requestDomains.join(', '))
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  generate(process.argv.includes('--check'))
}
