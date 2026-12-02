import { MAX_DOMAIN_LIST_LENGTH, MAX_LIST_ENTRIES } from '../core/domain-validator.mjs'
import { FILTER_EXCEPTION_LIMIT, FILTER_RULESETS } from '../rules/filtering-policy.mjs'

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
  filteringForm: document.querySelector('#filtering-form'),
  filteringFields: document.querySelector('#filtering-fields'),
  filteringState: document.querySelector('#filtering-state'),
  filteringActive: document.querySelector('#filtering-active'),
  filteringExceptionsState: document.querySelector('#filtering-exceptions-state'),
  filteringVersion: document.querySelector('#filtering-version'),
  filteringRetry: document.querySelector('#filtering-retry'),
  filteringReload: document.querySelector('#filtering-reload'),
  filteringSites: document.querySelector('#filtering-sites'),
  filteringError: document.querySelector('#filtering-error'),
  adFilter: document.querySelector('#ad-filter'),
  trackerFilter: document.querySelector('#tracker-filter'),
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
  domainReload: document.querySelector('#domain-reload'),
  blockedDomains: document.querySelector('#blocked-domains'),
  exceptionDomains: document.querySelector('#exception-domains'),
  domainListsStatus: document.querySelector('#domain-lists-status')
}

document.documentElement.lang = message('@@ui_locale').replaceAll('_', '-')
ui.blockedDomains.maxLength = MAX_DOMAIN_LIST_LENGTH
ui.exceptionDomains.maxLength = MAX_DOMAIN_LIST_LENGTH
ui.filteringSites.maxLength = MAX_DOMAIN_LIST_LENGTH / MAX_LIST_ENTRIES * FILTER_EXCEPTION_LIMIT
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
let domainBaseline
let protectionLoaded = false
let filteringBaseline
const readFilteringForm = () => ({
  adBlockingEnabled: ui.adFilter.checked,
  trackerBlockingEnabled: ui.trackerFilter.checked,
  exceptions: ui.filteringSites.value
})
const readDomainForm = () => ({
  blockedDomains: ui.blockedDomains.value,
  exceptionDomains: ui.exceptionDomains.value
})

function filteringEdited() {
  const draft = readFilteringForm()
  return filteringBaseline && (draft.adBlockingEnabled !== filteringBaseline.adBlockingEnabled ||
    draft.trackerBlockingEnabled !== filteringBaseline.trackerBlockingEnabled ||
    draft.exceptions !== filteringBaseline.exceptions.join('\n'))
}

function domainsEdited() {
  const draft = readDomainForm()
  return domainBaseline && (draft.blockedDomains !== domainBaseline.blockedDomains.join('\n') ||
    draft.exceptionDomains !== domainBaseline.exceptionDomains.join('\n'))
}

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload })
  if (response?.activity === 'failed') activityWarning.hidden = false
  if (response?.activity === 'saved' && activityPanel.open) void refreshActivity()
  if (!response?.ok) throw new Error('Nexivail request failed')
  return response.data
}

function setBusy(busy) {
  ui.refresh.disabled = busy
  ui.hostSignals.disabled = busy || savedHostSignals === undefined
  ui.domainFields.disabled = busy || !domainBaseline
  ui.protectionEnabled.disabled = busy || !protectionLoaded
  ui.protectionRetry.disabled = busy
  ui.filteringFields.disabled = busy || !filteringBaseline
  ui.filteringRetry.disabled = busy
}

function renderFiltering({ state, enabled, dataVersion, requested, exceptionsApplied }, replaceDraft = false) {
  ui.filteringState.textContent = message(`filtering_${state}`)
  ui.filteringExceptionsState.textContent = message(exceptionsApplied === true
    ? 'filteringExceptionsVerified' : 'filteringExceptionsUnverified')
  const active = []
  if (enabled?.includes(FILTER_RULESETS.ads)) active.push(message('filteringAds'))
  if (enabled?.includes(FILTER_RULESETS.trackers)) active.push(message('filteringTrackers'))
  ui.filteringActive.textContent = enabled
    ? message('filteringActive', active.join(message('filteringSeparator')) || message('filteringNone'))
    : message('filteringUnknown')
  ui.filteringVersion.hidden = !dataVersion
  if (dataVersion) ui.filteringVersion.textContent = message('filteringVersion', dataVersion)
  ui.filteringRetry.hidden = state === 'ready'

  // 다시 확인하거나 오류가 발생해도 입력 중인 사이트 목록을 덮어쓰지 않는다.
  if (requested?.exceptions && (replaceDraft || !filteringEdited())) {
    ui.adFilter.checked = requested.adBlockingEnabled
    ui.trackerFilter.checked = requested.trackerBlockingEnabled
    ui.filteringSites.value = requested.exceptions.join('\n')
    filteringBaseline = requested
    ui.filteringReload.hidden = true
    ui.filteringError.hidden = true
  }
}

async function checkFiltering(type = 'getFilteringStatus', payload = {}, replaceDraft = false) {
  try {
    const status = await request(type, payload)
    if (status.conflict) {
      ui.filteringReload.hidden = false
      ui.filteringError.hidden = false
      ui.filteringError.textContent = message('settingsEditConflict')
      return
    }
    renderFiltering(status, replaceDraft || type === 'setFilteringSettings')
  } catch {
    if (type === 'setFilteringSettings') {
      ui.filteringError.hidden = false
      ui.filteringError.textContent = message('filteringSaveError')
    } else {
      renderFiltering({ state: 'failed', enabled: null }, false)
    }
  }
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
  domainBaseline = domainLists
  if (!ui.domainReload.hidden) ui.domainListsStatus.textContent = ''
  ui.domainReload.hidden = true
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

async function inspect(includeFiltering = false, reloadForm) {
  clearResult('loading')
  try {
    const { result, risk, showHostSignals, domainLists, protection, filtering } = await request('inspect', {
      includeDomainLists: includeFiltering || !domainBaseline,
      includeFiltering,
      includeExceptions: includeFiltering
    })
    savedHostSignals = showHostSignals
    ui.hostSignals.checked = showHostSignals
    // 편집을 시작한 저장값과 작성 중인 입력을 분리한다.
    if (domainLists.blockedDomains && (reloadForm === 'domain' || !domainsEdited())) fillDomainLists(domainLists)
    renderDomainListIssues(domainLists)
    renderProtection(protection)
    if (filtering) renderFiltering(filtering, reloadForm === 'filtering')
    renderResult(result, risk)
  } catch {
    clearResult('inspectionError')
    renderProtection({ state: 'unverified', desiredEnabled: null, ruleCount: null })
    protectionLoaded = false
    if (includeFiltering) await checkFiltering('getFilteringStatus', { includeExceptions: true }, reloadForm === 'filtering')
  }
}

async function refresh(reloadForm) {
  setBusy(true)
  ui.settingsError.hidden = true
  await inspect(true, reloadForm)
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
ui.filteringRetry.addEventListener('click', async () => {
  setBusy(true)
  ui.filteringError.hidden = true
  ui.filteringState.textContent = message('filtering_updating')
  await checkFiltering('refreshFiltering', { includeExceptions: true })
  setBusy(false)
})
ui.filteringForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (ui.filteringFields.disabled) return
  setBusy(true)
  ui.filteringError.hidden = true
  await checkFiltering('setFilteringSettings', { value: readFilteringForm(), expected: filteringBaseline })
  setBusy(false)
})
ui.refresh.addEventListener('click', () => refresh())
ui.filteringReload.addEventListener('click', () => refresh('filtering'))
ui.domainReload.addEventListener('click', () => refresh('domain'))
ui.domainLists.addEventListener('submit', async event => {
  event.preventDefault()
  if (ui.domainFields.disabled) return
  setBusy(true)
  ui.domainListsStatus.textContent = ''
  try {
    const domainLists = await request('setDomainLists', {
      value: readDomainForm(), expected: domainBaseline
    })
    if (domainLists.conflict) {
      ui.domainReload.hidden = false
      ui.domainListsStatus.textContent = message('settingsEditConflict')
      return
    }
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

const privacyButton = document.querySelector('#privacy-inspect')
const privacyState = document.querySelector('#privacy-state')
const privacyFindings = document.querySelector('#privacy-findings')
let privacyRun = 0

ui.refresh.addEventListener('click', () => {
  // 기본 재검사 후에도 이전 페이지의 개인정보 결과를 재사용하지 않는다.
  privacyRun++
  privacyState.textContent = message('privacy_idle')
  privacyFindings.replaceChildren()
  privacyFindings.hidden = true
})

privacyButton.addEventListener('click', async () => {
  const run = ++privacyRun
  privacyButton.disabled = true
  privacyState.textContent = message('privacy_running')
  privacyFindings.replaceChildren()
  privacyFindings.hidden = true
  try {
    const result = await request('inspectPrivacy')
    if (run !== privacyRun) return
    const state = result.status === 'complete' && !result.signals.length ? 'clear' : result.status
    privacyState.textContent = message(`privacy_${state}`)
    for (const code of [...(result.signals ?? []), ...(result.limits ?? []), ...(result.areas ?? [])]) {
      const item = document.createElement('li')
      item.textContent = message(`privacy_${code}`)
      privacyFindings.append(item)
    }
    privacyFindings.hidden = !privacyFindings.childElementCount
  } catch {
    if (run === privacyRun) privacyState.textContent = message('privacy_failed')
  } finally {
    privacyButton.disabled = false
  }
})

const activityPanel = document.querySelector('#activity-panel')
const activityWarning = document.querySelector('#activity-warning')
const activitySwitch = document.querySelector('#activity-enabled')
const activityList = document.querySelector('#activity-list')
const activityStatus = document.querySelector('#activity-status')
const activityRefresh = document.querySelector('#activity-refresh')
const activityClear = document.querySelector('#activity-clear')
const activityConfirm = document.querySelector('#activity-confirm')
const activityDelete = document.querySelector('#activity-delete')
const activityCancel = document.querySelector('#activity-cancel')
let activityDate
let activitySnapshot
let activityBusy = false
let activityRefreshPending = false

activityPanel.closest('section').setAttribute('aria-label', message('activityTitle'))
activityWarning.textContent = message('activityWriteFailed')

async function refreshActivity(type = 'getActivity', payload) {
  if (activityBusy) {
    if (type === 'getActivity') activityRefreshPending = true
    return
  }
  activityBusy = true
  activitySwitch.disabled = activityRefresh.disabled = activityClear.disabled = activityDelete.disabled = activityCancel.disabled = true
  try {
    activitySnapshot = await request(type, payload)
    const { enabled, damaged, count, entries } = activitySnapshot
    activityStatus.textContent = [message('activityCount', String(count)), damaged ? message('activityDamaged') : '']
      .filter(Boolean).join(' ')
    activityList.replaceChildren()
    // Worker가 검증한 최근 20개만 텍스트로 렌더링한다.
    for (const { timestamp, type, outcome } of entries) {
      activityDate ??= new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'short' })
      const item = document.createElement('li')
      item.textContent = [activityDate.format(timestamp), message(`activityType_${type}`),
        message(`activityOutcome_${outcome}`)].join(' · ')
      activityList.append(item)
    }
    activityList.hidden = entries.length === 0
    activitySwitch.checked = enabled
    activitySwitch.indeterminate = false
    return true
  } catch {
    activitySnapshot = undefined
    activityStatus.textContent = message('activityOperationFailed')
    activityList.replaceChildren()
    activityList.hidden = true
    activitySwitch.indeterminate = true
    return false
  } finally {
    activityBusy = false
    activityRefresh.disabled = activityDelete.disabled = activityCancel.disabled = false
    activitySwitch.disabled = !activitySnapshot
    activityClear.disabled = !activitySnapshot?.count && !activitySnapshot?.damaged
    if (activityRefreshPending && activityPanel.open) {
      activityRefreshPending = false
      void refreshActivity()
    }
  }
}

activityPanel.addEventListener('toggle', () => {
  activityConfirm.hidden = true
  if (activityPanel.open) void refreshActivity()
  else activityRefreshPending = false
})
activitySwitch.addEventListener('change', () => refreshActivity('setActivityEnabled', { value: activitySwitch.checked }))
activityRefresh.addEventListener('click', () => refreshActivity())
activityClear.addEventListener('click', () => { activityConfirm.hidden = false })
activityCancel.addEventListener('click', () => { activityConfirm.hidden = true })
activityDelete.addEventListener('click', async () => {
  if (activityBusy) return
  // 조회 중에는 확인을 유지하고, 실제 삭제 응답을 받은 뒤에만 닫는다.
  if (await refreshActivity('clearActivity')) activityConfirm.hidden = true
})
