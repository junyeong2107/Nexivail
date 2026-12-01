import { MAX_DOMAIN_LIST_LENGTH } from '../core/domain-validator.mjs'

const message = (key, substitutions) => chrome.i18n.getMessage(key, substitutions)
const ui = {
  hostname: document.querySelector('#hostname'),
  connection: document.querySelector('#connection'),
  status: document.querySelector('#status'),
  unavailableLevel: document.querySelector('#unavailable-level'),
  signals: document.querySelector('#signals'),
  refresh: document.querySelector('#refresh'),
  hostSignals: document.querySelector('#host-signals'),
  settingsError: document.querySelector('#settings-error'),
  protectionEnabled: document.querySelector('#protection-enabled'),
  protectionState: document.querySelector('#protection-state'),
  protectionRules: document.querySelector('#protection-rules'),
  protectionExceptions: document.querySelector('#protection-exceptions'),
  protectionData: document.querySelector('#protection-data'),
  protectionRetry: document.querySelector('#protection-retry'),
  protectionError: document.querySelector('#protection-error'),
  risk: document.querySelector('#risk'),
  riskLevel: document.querySelector('#risk-level'),
  riskScore: document.querySelector('#risk-score'),
  registeredDomain: document.querySelector('#registered-domain'),
  knownListStatus: document.querySelector('#known-list-status'),
  listMatch: document.querySelector('#list-match'),
  evidence: document.querySelector('#risk-evidence'),
  uncheckedItems: document.querySelector('#unchecked-items'),
  domainLists: document.querySelector('#domain-lists'),
  domainListIssues: document.querySelector('#domain-list-issues'),
  domainFields: document.querySelector('#domain-fields'),
  blockedDomains: document.querySelector('#blocked-domains'),
  exceptionDomains: document.querySelector('#exception-domains'),
  domainListsStatus: document.querySelector('#domain-lists-status')
}

document.documentElement.lang = message('@@ui_locale').replaceAll('_', '-')
ui.blockedDomains.maxLength = MAX_DOMAIN_LIST_LENGTH
ui.exceptionDomains.maxLength = MAX_DOMAIN_LIST_LENGTH
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = message(element.dataset.i18n)
}

const unavailableMessages = {
  unavailable: 'unavailable',
  unsupported: 'unsupported',
  invalid: 'invalid'
}
const signalMessages = {
  ipHost: 'signalIpHost',
  punycodeHost: 'signalPunycodeHost',
  userInfo: 'signalUserInfo'
}
let savedHostSignals
let loadedDomainLists = false
let protectionLoaded = false

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload })
  if (!response?.ok) throw new Error('Nexivail request failed')
  return response.data
}

function setBusy(busy) {
  ui.refresh.disabled = busy
  ui.hostSignals.disabled = busy || savedHostSignals === undefined
  ui.domainFields.disabled = busy || !loadedDomainLists
  ui.protectionEnabled.disabled = busy || !protectionLoaded
  ui.protectionRetry.disabled = busy
}

function renderProtection(protection) {
  const { state, desiredEnabled, ruleCount, exceptionCount, knownRiskAvailable, unsupportedHost } = protection
  protectionLoaded = state !== 'updating'
  ui.protectionEnabled.checked = desiredEnabled ?? (ruleCount > 0)
  ui.protectionState.textContent = state === 'unsupportedRule' && unsupportedHost
    ? message('protectionUnsupportedHost', unsupportedHost)
    : message(`protection_${state}`)
  ui.protectionRules.hidden = ruleCount === null
  ui.protectionRules.textContent = ruleCount === null ? '' : message('protectionRuleCount', String(ruleCount))
  const enabled = state === 'active' || state === 'enabledEmpty'
  ui.protectionExceptions.hidden = !enabled
  ui.protectionExceptions.textContent = enabled ? message('protectionExceptionCount', String(exceptionCount)) : ''
  ui.protectionData.hidden = knownRiskAvailable === undefined
  ui.protectionData.textContent = message(knownRiskAvailable ? 'protectionDataAvailable' : 'protectionDataUnavailable')
  ui.protectionRetry.hidden = enabled || state === 'disabled'
}

function clearResult(status) {
  ui.hostname.hidden = true
  ui.hostname.textContent = ''
  ui.connection.hidden = true
  ui.connection.textContent = ''
  ui.signals.hidden = true
  ui.signals.replaceChildren()
  ui.risk.hidden = true
  ui.unavailableLevel.hidden = status === 'loading'
  ui.status.textContent = message(status)
}

function renderRisk(risk) {
  ui.riskLevel.textContent = message(`level_${risk.level}`)
  ui.riskScore.textContent = message('riskScore', String(risk.score))
  ui.registeredDomain.hidden = !risk.registrableDomain
  ui.registeredDomain.textContent = risk.registrableDomain ? message('registeredDomain', risk.registrableDomain) : ''
  ui.knownListStatus.textContent = message(`knownList_${risk.knownListStatus}`)
  ui.listMatch.hidden = !risk.listMatch
  ui.listMatch.textContent = risk.listMatch
    ? message(`list_${risk.listMatch.type}`, risk.listMatch.hostname)
    : ''
  ui.evidence.replaceChildren()
  for (const item of risk.evidence) {
    const entry = document.createElement('li')
    const args = [String(item.points)]
    if (item.brand) args.push(item.brand)
    const key = item.reason ? `evidence_${item.code}_${item.reason}` : `evidence_${item.code}`
    entry.textContent = message(key, args)
    ui.evidence.append(entry)
  }
  ui.evidence.hidden = risk.evidence.length === 0
  ui.uncheckedItems.replaceChildren()
  // 위험 목록의 미설정 또는 부분 검사 상태는 전용 결과 문구에서 이미 표시한다.
  for (const item of risk.notChecked.filter(item => item !== 'knownRiskDomains')) {
    const entry = document.createElement('li')
    entry.textContent = message(`unchecked_${item}`)
    ui.uncheckedItems.append(entry)
  }
  ui.uncheckedItems.hidden = ui.uncheckedItems.childElementCount === 0
  ui.risk.hidden = false
  ui.unavailableLevel.hidden = true
}

function fillDomainLists(domainLists) {
  ui.blockedDomains.value = domainLists.blockedDomains.join('\n')
  ui.exceptionDomains.value = domainLists.exceptionDomains.join('\n')
  loadedDomainLists = true
}

function renderDomainListIssues(domainLists) {
  // URL을 검사할 수 없는 탭에서도 목록 복구에 필요한 상태를 설정에 표시한다.
  ui.domainListIssues.replaceChildren()
  for (const { list, status } of domainLists.userListIssues ?? []) {
    const entry = document.createElement('li')
    entry.textContent = message(`domainListIssue_${status}`, list ? message(list) : undefined)
    ui.domainListIssues.append(entry)
  }
  ui.domainListIssues.hidden = ui.domainListIssues.childElementCount === 0
}

function renderResult(result, risk) {
  if (result.status !== 'ok' || !risk.completed) {
    clearResult(unavailableMessages[result.status] ?? 'inspectionError')
    return
  }

  // 탭에서 가져온 호스트는 HTML이 아닌 텍스트로만 표시한다.
  ui.hostname.textContent = result.hostname
  ui.hostname.hidden = false
  ui.connection.textContent = message(result.scheme === 'https' ? 'connectionHttps' : 'connectionHttp')
  ui.connection.classList.toggle('warning', result.scheme === 'http')
  ui.connection.hidden = false

  const entries = result.signals.filter(code => Object.hasOwn(signalMessages, code))
  for (const code of entries) {
    const item = document.createElement('li')
    item.textContent = message(signalMessages[code])
    ui.signals.append(item)
  }
  ui.signals.hidden = entries.length === 0
  ui.status.textContent = entries.length > 0
    ? message('hasSignals')
    : ''
  renderRisk(risk)
}

async function inspect() {
  clearResult('loading')
  try {
    const { result, risk, showHostSignals, domainLists, protection } = await request('inspect', {
      includeDomainLists: !loadedDomainLists
    })
    savedHostSignals = showHostSignals
    ui.hostSignals.checked = showHostSignals
    // 다시 검사해도 사용자가 편집 중인 목록은 덮어쓰지 않는다.
    if (!loadedDomainLists) fillDomainLists(domainLists)
    renderDomainListIssues(domainLists)
    renderProtection(protection)
    renderResult(result, risk)
  } catch {
    clearResult('inspectionError')
    renderProtection({ state: 'unverified', desiredEnabled: null, ruleCount: null })
    protectionLoaded = false
  }
}

async function refresh() {
  setBusy(true)
  ui.settingsError.hidden = true
  await inspect()
  setBusy(false)
}

async function changeProtection(type, payload) {
  setBusy(true)
  ui.protectionError.hidden = true
  try {
    renderProtection(await request(type, payload))
  } catch {
    // 실패한 쓰기의 이전 적용 상태를 다시 읽는다.
    await inspect()
    ui.protectionError.hidden = false
    ui.protectionError.textContent = message('protectionError')
  } finally {
    setBusy(false)
  }
}

ui.protectionEnabled.addEventListener('change', () =>
  changeProtection('setProtectionEnabled', { value: ui.protectionEnabled.checked }))
ui.protectionRetry.addEventListener('click', () => changeProtection('refreshProtection'))
ui.refresh.addEventListener('click', refresh)
ui.domainLists.addEventListener('submit', async event => {
  event.preventDefault()
  setBusy(true)
  ui.domainListsStatus.textContent = ''
  try {
    const domainLists = await request('setDomainLists', {
      value: {
        blockedDomains: ui.blockedDomains.value,
        exceptionDomains: ui.exceptionDomains.value
      }
    })
    fillDomainLists(domainLists)
    renderDomainListIssues(domainLists)
    ui.domainListsStatus.textContent = message('domainListsSaved')
    await inspect()
  } catch {
    ui.domainListsStatus.textContent = message('domainListsError')
  } finally {
    setBusy(false)
  }
})
ui.hostSignals.addEventListener('change', async () => {
  setBusy(true)
  ui.settingsError.hidden = true
  const value = ui.hostSignals.checked
  try {
    await request('setHostSignals', { value })
    savedHostSignals = value
    await inspect()
  } catch {
    ui.hostSignals.checked = savedHostSignals
    ui.settingsError.textContent = message('settingsError')
    ui.settingsError.hidden = false
  } finally {
    setBusy(false)
  }
})

void refresh()
