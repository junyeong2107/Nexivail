import { FILTER_RULESETS } from '../rules/filtering-policy.mjs'
import { mountDownloads } from '../ui/downloads.mjs'
import { mountTheme } from '../ui/theme.mjs'
import { mountEditors } from '../ui/editors.mjs'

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
  filteringState: document.querySelector('#filtering-state'),
  filteringActive: document.querySelector('#filtering-active'),
  filteringExceptionsState: document.querySelector('#filtering-exceptions-state'),
  filteringVersion: document.querySelector('#filtering-version'),
  filteringRetry: document.querySelector('#filtering-retry'),
  risk: document.querySelector('#risk'),
  riskLevel: document.querySelector('#risk-level'),
  riskScore: document.querySelector('#risk-score'),
  registeredDomain: document.querySelector('#registered-domain'),
  knownListStatus: document.querySelector('#known-list-status'),
  listMatch: document.querySelector('#list-match'),
  evidence: document.querySelector('#risk-evidence'),
  uncheckedItems: document.querySelector('#unchecked-items'),
}

document.documentElement.lang = message('@@ui_locale').replaceAll('_', '-')
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = message(element.dataset.i18n)
}

const unavailableMessages = {
  unavailable: 'unavailable',
  unsupported: 'unsupported',
  invalid: 'invalid',
  changed: 'inspectionChanged'
}
const signalMessages = {
  ipHost: 'signalIpHost',
  punycodeHost: 'signalPunycodeHost',
  userInfo: 'signalUserInfo'
}
let savedHostSignals
let protectionLoaded = false
let view = 'home'
let busy = false
let protectionPending = false
const downloads = mountDownloads({ request, message })
const editors = mountEditors({
  request,
  onFilteringSaved: renderFiltering,
  onReload: () => loadFiltering(true)
})

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload })
  if (response?.activity === 'failed') activityWarning.hidden = false
  if (!response?.ok) throw new Error('Nexivail request failed')
  return response.data
}

function setBusy(working) {
  busy = working
  ui.refresh.disabled = busy
  ui.hostSignals.disabled = busy || savedHostSignals === undefined
  ui.protectionEnabled.disabled = busy || !protectionLoaded
  ui.protectionRetry.disabled = busy
  editors.setBusy(busy)
  ui.filteringRetry.disabled = busy
  if (!busy && protectionPending && view === 'protection') void loadProtectionView()
}

async function loadProtectionView() {
  protectionPending = busy
  if (busy) return
  setBusy(true)
  ui.protectionState.textContent = message('protection_updating')
  ui.filteringState.textContent = message('filtering_updating')
  try {
    const { protection, filtering } = await request('getDashboardProtection')
    renderProtection(protection)
    renderFiltering(filtering)
  } catch {
    renderProtection({ state: 'unverified', desiredEnabled: null, ruleCount: null })
    renderFiltering({ state: 'failed', enabled: null })
    protectionLoaded = false
  } finally {
    setBusy(false)
  }
}

function renderFiltering(status, replaceDraft = false) {
  const { state, enabled, dataVersion, exceptionsApplied } = status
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
  document.querySelector('#filtering-options').hidden = status.requested?.valid !== false

  document.querySelector('#home-filtering').textContent = [
    ui.filteringState.textContent, enabled ? ui.filteringActive.textContent : ''
  ].filter(Boolean).join(' · ')
  editors.renderFiltering(status, replaceDraft)
}

async function loadFiltering(replace = false, type = 'getFilteringStatus') {
  if (busy) return
  setBusy(true)
  try {
    renderFiltering(await request(type, { includeExceptions: true }), replace)
  } catch {
    renderFiltering({ state: 'failed', enabled: null })
  } finally {
    setBusy(false)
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
  document.querySelector('#home-domain').textContent = ui.protectionState.textContent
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
  ui.risk.dataset.level = risk.level
  const mark = { none: '○', low: '◇', caution: '△', high: '!' }[risk.level] ?? '–'
  ui.riskLevel.textContent = mark + ' ' + message(`level_${risk.level}`)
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
  const leading = document.querySelector('#risk-leading')
  leading.textContent = ui.evidence.firstElementChild?.textContent ?? ''
  leading.hidden = !leading.textContent
  ui.uncheckedItems.replaceChildren()
  // 위험 목록의 미설정 또는 부분 검사 상태는 전용 결과 문구에서 이미 표시한다.
  for (const item of risk.notChecked.filter(item => item !== 'knownRiskDomains')) {
    const entry = document.createElement('li')
    entry.textContent = message(`unchecked_${item}`)
    ui.uncheckedItems.append(entry)
  }
  ui.uncheckedItems.hidden = ui.uncheckedItems.childElementCount === 0
  document.querySelector('#risk-partial').hidden = ui.uncheckedItems.hidden
  ui.risk.hidden = false
  ui.unavailableLevel.hidden = true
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
    const { result, risk, showHostSignals, protection, filtering } = await request('inspect', {
      includeDomainLists: false, includeFiltering: true, includeExceptions: view === 'protection'
    })
    savedHostSignals = showHostSignals
    ui.hostSignals.checked = showHostSignals
    renderProtection(protection)
    if (filtering) renderFiltering(filtering)
    renderResult(result, risk)
  } catch {
    clearResult('inspectionError')
    renderProtection({ state: 'unverified', desiredEnabled: null, ruleCount: null })
    renderFiltering({ state: 'failed', enabled: null })
    protectionLoaded = false
  }
}

async function refresh() {
  if (busy) return
  setBusy(true)
  ui.settingsError.hidden = true
  await inspect()
  setBusy(false)
}

async function changeProtection(type, payload) {
  if (busy) return
  setBusy(true)
  ui.protectionError.hidden = true
  try {
    const result = await request(type, payload)
    if (result.busy) {
      await inspect()
      ui.protectionError.textContent = message('protectionBusy')
      ui.protectionError.hidden = false
    } else renderProtection(result)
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
ui.filteringRetry.addEventListener('click', () => loadFiltering(false, 'refreshFiltering'))
ui.refresh.addEventListener('click', refresh)
async function openOptions(error) {
  error.hidden = true
  try {
    await chrome.runtime.openOptionsPage()
  } catch {
    error.textContent = message('settingsError')
    error.hidden = false
  }
}
document.querySelector('#open-options').addEventListener('click', () => openOptions(document.querySelector('#options-error')))
document.querySelector('#filtering-options').addEventListener('click', () => openOptions(document.querySelector('#filtering-error')))

ui.hostSignals.addEventListener('change', async () => {
  if (busy) return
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


const privacyButton = document.querySelector('#privacy-inspect')
const privacyState = document.querySelector('#privacy-state')
const privacyFindings = document.querySelector('#privacy-findings')
let privacyRun = 0

function clearPrivacy() {
  // 화면 전환과 재검사는 오래된 페이지의 응답도 무효화한다.
  privacyRun++
  privacyButton.disabled = false
  privacyState.textContent = message('privacy_idle')
  privacyFindings.replaceChildren()
  privacyFindings.hidden = true
}

ui.refresh.addEventListener('click', () => {
  clearPrivacy()
  void downloads.refreshStatus()
})

privacyButton.addEventListener('click', async () => {
  if (view !== 'protection' || privacyButton.disabled) return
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
    if (run === privacyRun) privacyButton.disabled = false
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
let activityRevision = 0

activityPanel.closest('section').setAttribute('aria-label', message('activityTitle'))
activityWarning.textContent = message('activityWriteFailed')

async function refreshActivity(type = 'getActivity', payload) {
  if (activityBusy) {
    if (type === 'getActivity') activityRefreshPending = true
    return
  }
  const revision = activityRevision
  activityBusy = true
  activitySwitch.disabled = activityRefresh.disabled = activityClear.disabled = activityDelete.disabled = activityCancel.disabled = true
  try {
    const result = await request(type, payload)
    if (revision !== activityRevision) return true
    activitySnapshot = result
    const { enabled, damaged, count, entries } = activitySnapshot
    activityStatus.textContent = [message('activityCount', String(count)), damaged ? message('activityDamaged') : '']
      .filter(Boolean).join(' ')
    activityList.replaceChildren()
    // Worker가 검증한 최근 20개만 텍스트로 렌더링한다.
    for (const { timestamp, type, outcome } of entries) {
      activityDate ??= new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'short' })
      const item = document.createElement('li')
      const scan = type === 'download' || type === 'privacy'
      const outcomeKey = scan && (outcome === 'success' || outcome === 'partial')
        ? `activityScan_${outcome}` : `activityOutcome_${outcome}`
      item.textContent = [activityDate.format(timestamp), message(`activityType_${type}`),
        message(outcomeKey)].join(' · ')
      activityList.append(item)
    }
    activityList.hidden = entries.length === 0
    activitySwitch.checked = enabled
    activitySwitch.indeterminate = false
    return true
  } catch {
    if (revision !== activityRevision) return false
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
    if (activityRefreshPending) {
      activityRefreshPending = false
      if (view === 'activity' && activityPanel.open) void refreshActivity()
    }
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !Object.hasOwn(changes, 'protectionActivity')) return
  const { oldValue, newValue } = changes.protectionActivity
  // 조회 중 같은 세대의 만료·손상 항목 정리는 현재 응답에서 처리한다.
  if (activityBusy && typeof oldValue?.generation === 'string' && oldValue.generation === newValue?.generation &&
      oldValue.enabled === newValue.enabled && Array.isArray(oldValue.entries) && Array.isArray(newValue.entries) &&
      newValue.entries.length < oldValue.entries.length) return
  // 다른 확장 화면에서 기록을 삭제해도 이전 목록과 대기 중인 응답을 버린다.
  activityRevision++
  activitySnapshot = undefined
  activityList.replaceChildren()
  activityList.hidden = true
  activityStatus.textContent = message('activityLoading')
  activitySwitch.indeterminate = activitySwitch.disabled = activityClear.disabled = true
  if (view === 'activity' && activityPanel.open) void refreshActivity()
})

activityPanel.addEventListener('toggle', () => {
  activityConfirm.hidden = true
  if (view === 'activity' && activityPanel.open) void refreshActivity()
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

const viewButtons = [...document.querySelectorAll('[data-view-button]')]
const views = new Map(viewButtons.map(button => [button.dataset.viewButton, document.getElementById(button.getAttribute('aria-controls'))]))
const scrollContainer = document.querySelector('main')
function showView(next) {
  if (view === next) return
  if (view === 'protection') clearPrivacy()
  if (view === 'activity') activityConfirm.hidden = true
  view = next
  downloads.showView(next)
  // 화면은 한 번 구성하고 선택한 패널만 표시한다.
  for (const button of viewButtons) {
    const current = button.dataset.viewButton
    const selected = current === view
    button.setAttribute('aria-pressed', String(selected))
    views.get(current).hidden = !selected
  }
  ui.refresh.hidden = next !== 'home'
  scrollContainer.scrollTop = 0
  if (next === 'protection') void loadProtectionView()
  if (next === 'activity' && activityPanel.open && !activitySnapshot) void refreshActivity()
}

for (const button of viewButtons) {
  button.addEventListener('click', () => showView(button.dataset.viewButton))
}
document.querySelector('#privacy-shortcut').addEventListener('click', () => {
  showView('protection')
  privacyButton.focus()
})
for (const element of document.querySelectorAll('[data-i18n-aria]')) {
  element.setAttribute('aria-label', message(element.dataset.i18nAria))
}
document.querySelector('#version').textContent = message('displayVersion', chrome.runtime.getManifest().version)
downloads.showView(view)
void mountTheme()
void refresh()
