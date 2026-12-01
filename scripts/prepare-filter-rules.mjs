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
  const backed = new Set(approved.filter(domain => domain.split('.').some((_, index, labels) => positive.has(labels.slice(index).join('.')))))
  stats.outsideSelection = [...positive].filter(domain => !approved.some(candidate => under(candidate, domain))).length
  if (backed.size !== approved.length) throw Error('Approved host has no upstream block: ' + approved.filter(domain => !backed.has(domain)).join(', '))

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

      // 프레임 문서 예외의 경로를 유지하고 자식 요청에도 적용한다.
      if (document && anchor && options.every(option => documentType.has(option)) && !/[\s$]/.test(pattern)) {
        allowances.set(line, { action: { type: 'allowAllRequests' }, condition: {
          urlFilter: pattern, resourceTypes: ['main_frame', 'sub_frame']
        } })
      } else if (!document && (options.includes('~third-party') ||
          (options.some(option => cosmeticType.has(option)) && options.every(option =>
            cosmeticType.has(option) || option === 'third-party' || option.startsWith('domain='))))) {
        stats.exceptionIgnored++
      } else if (anchor) {
        if (document) excludedInitiators.add(anchor)
        else disabled.add(anchor)
        stats.exceptionAnchored++
      } else if (initiators.some(value => !value.startsWith('~'))) {
        // 경로나 리소스 종류를 무시한 더 넓은 허용은 과차단보다 보수적이다.
        for (const value of initiators.filter(name => !name.startsWith('~'))) {
          const domain = host(value)
          if (!domain) throw Error('Unsupported exception initiator: ' + line)
          excludedInitiators.add(domain)
        }
        stats.exceptionScoped++
      } else if (line === '@@||coremetrics.com*/eluminate.js') {
        allowances.set(line, { action: { type: 'allow' }, condition: { ...FILTER_WEB, urlFilter: pattern, resourceTypes } })
      } else {
        throw Error('Unscoped exception cannot be preserved: ' + line)
      }
    }
  }
  const allowed = [...backed].filter(candidate => ![...disabled].some(domain => under(candidate, domain) || under(domain, candidate)))
  stats.excluded = backed.size - allowed.length
  const exclusions = [...excludedInitiators].sort()
  const rules = allowed.length ? [{
    id: 1, priority: FILTER_PRIORITIES.block, action: { type: 'block' },
    condition: { ...FILTER_WEB, resourceTypes, requestDomains: allowed,
      ...(exclusions.length ? { excludedInitiatorDomains: exclusions } : {}) }
  }] : []
  const exceptions = [...allowances.keys()].sort()
  stats.exceptionTranslated = exceptions.length
  for (const [index, key] of exceptions.entries()) {
    rules.push({ id: index + 2, priority: FILTER_PRIORITIES.upstreamException, ...allowances.get(key) })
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
  const exceptions = pin.exceptions.map(load)
  for (const [category, data] of Object.entries(pin.categories)) {
    const { rules, stats } = convertRules(data.sources.map(load), exceptions, data.hosts, category)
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
