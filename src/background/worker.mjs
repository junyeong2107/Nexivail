import { inspectActiveTab } from './inspection.mjs'
import { createPrivacyInspection } from './privacy-inspection.mjs'
import { createDownloadInspection, DOWNLOAD_ENABLED_KEY } from './download-inspection.mjs'
import { createRuleManager } from './rule-manager.mjs'
import { createFilteringManager } from './filtering-manager.mjs'
import { createActivityRecorder, domainListChanges, filteringChanges, filteringOutcome, privacyOutcome, protectionOutcome } from './activity-manager.mjs'
import { createActivityStore } from '../storage/activity-store.mjs'
import { createSettingsStore, FILTERING_SETTINGS_KEY, PROTECTION_AWAITING_LISTS_KEY, PROTECTION_ENABLED_KEY } from '../storage/settings.mjs'

const settings = createSettingsStore(chrome.storage.local)
const protection = createRuleManager(chrome.declarativeNetRequest, settings)
const filtering = createFilteringManager(chrome.declarativeNetRequest, settings)
const inspectPrivacy = createPrivacyInspection(chrome.tabs, chrome.scripting)
const download = createDownloadInspection({
  storage: chrome.storage.local, permissions: chrome.permissions, getDownloads: () => chrome.downloads
})
const activity = createActivityStore(chrome.storage.local)
const record = createActivityRecorder(activity)
const recorded = (failureType, operation) => (message, notify) =>
  record((observe, finish) => operation(message, observe, finish),
    typeof failureType === 'function' ? failureType(message) : failureType, notify)
const domainKind = value => value === true ? 'domainOn' : 'domainOff'
function activityMessage(message, withValue = false) {
  if (Object.keys(message).length !== (withValue ? 2 : 1) ||
      (withValue && (!Object.hasOwn(message, 'value') || typeof message.value !== 'boolean'))) {
    throw TypeError('Invalid activity message')
  }
}

const popupUrl = chrome.runtime.getURL('popup/index.html')
const optionsUrl = chrome.runtime.getURL('options/index.html')
const optionsMessages = new Set(['getEditorSettings', 'setDomainLists', 'setFilteringSettings'])
const downloadMessages = new Set(['getDownloadStatus', 'setDownloadEnabled', 'inspectDownloads'])
const downloadOutcomes = {
  complete: 'success', empty: 'success', partial: 'partial', failed: 'failed'
}
const handlers = {
  getDownloadStatus: () => download.status(),
  setDownloadEnabled: message => download.setEnabled(message.value),
  inspectDownloads: recorded(null, async (_, observe, finish) => {
    let deliveryStarted = false
    const recordResult = result => {
      const outcome = downloadOutcomes[result.status]
      if (outcome) observe(['download'], outcome)
    }
    const result = await download.inspect({ beforeDelivery: result => {
      deliveryStarted = true
      return finish(() => recordResult(result))
    } })
    // 전달 단계 전 검색 실패 등은 여기서 기록한다. 끝난 기록은 다시 구성하지 않는다.
    if (!deliveryStarted) recordResult(result)
    return result
  }),
  async getDashboardProtection() {
    const { protectionIntent, filteringIntent } = await settings.getSettings({
      includeProtectionIntent: true, includeFilteringIntent: true
    })
    await filtering.initialize()
    return {
      protection: await protection.getStatusForInspection(protectionIntent),
      filtering: filtering.statusForInspection(filteringIntent, true)
    }
  },
  async getEditorSettings() {
    const { domainLists, filteringIntent } = await settings.getSettings({ includeFilteringIntent: true })
    await filtering.initialize()
    return { domainLists, filtering: filtering.statusForInspection(filteringIntent, true) }
  },
  inspect: message => inspectActiveTab(chrome.tabs, settings, {
    includeDomainLists: message.includeDomainLists !== false,
    resolveProtection: protection.getStatusForInspection,
    resolveFiltering: message.includeFiltering === true
      ? async intent => {
          await filtering.initialize()
          return filtering.statusForInspection(intent, message.includeExceptions === true)
        }
      : undefined
  }),
  inspectPrivacy: recorded('privacy', async (_, observe, finish) => {
    let deliveryStarted = false
    const result = await inspectPrivacy({
      beforeDelivery: latest => {
        deliveryStarted = true
        return finish(() => observe(['privacy'], privacyOutcome(latest())))
      }
    })
    if (!deliveryStarted) observe(['privacy'], privacyOutcome(result))
    return result
  }),
  setHostSignals: message => settings.setHostSignals(message.value),
  setDomainLists: recorded('domainListsSave', (message, observe) => protection.setDomainLists(message.value,
    observe ? (before, after, status) => observe(() => before ? domainListChanges(before, after) : ['domainListsSave'],
      before ? protectionOutcome(status, true) : 'unverified') : undefined, message.expected)),
  setProtectionEnabled: recorded(message => typeof message.value === 'boolean' ? domainKind(message.value) : null,
    (message, observe) => protection.setEnabled(message.value, observe ? (before, after, status) => {
      if (before?.enabled === after || (before && before.enabled === undefined && !after)) return
      observe([domainKind(after)], before ? protectionOutcome(status) : 'unverified')
    } : undefined)),
  refreshProtection: recorded('domainRefresh', async (_, observe) => {
    const status = await protection.refresh()
    observe?.(['domainRefresh'], protectionOutcome(status))
    return status
  }),
  getFilteringStatus: message => filtering.readStatus(message.includeExceptions === true),
  setFilteringSettings: recorded('filteringSave', (message, observe) => filtering.save(message.value,
    observe ? (before, after, status) => observe(() => before?.valid ? filteringChanges(before, after) : ['filteringSave'],
      before?.valid ? type => filteringOutcome(status, type) : 'unverified') : undefined, message.expected)),
  refreshFiltering: recorded('filteringRefresh', async (message, observe) => {
    await filtering.refresh()
    const status = await filtering.readStatus(message.includeExceptions === true)
    observe?.(['filteringRefresh'], filteringOutcome(status))
    return status
  }),
  getActivity: message => {
    activityMessage(message)
    return activity.view()
  },
  setActivityEnabled: message => {
    activityMessage(message, true)
    return activity.setEnabled(message.value)
  },
  clearActivity: message => {
    activityMessage(message)
    return activity.clear()
  }
}

// Worker가 중지 후 다시 시작되어도 이벤트를 받을 수 있도록 최상위에서 등록한다.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  if (Object.hasOwn(changes, DOWNLOAD_ENABLED_KEY)) download.invalidate()
  const listsChanged = Object.hasOwn(changes, 'domainLists')
  if (listsChanged) settings.invalidateDomainLists()
  if (listsChanged || Object.hasOwn(changes, PROTECTION_ENABLED_KEY) ||
      Object.hasOwn(changes, PROTECTION_AWAITING_LISTS_KEY)) void protection.settingsChanged()
  if (Object.hasOwn(changes, FILTERING_SETTINGS_KEY)) void filtering.settingsChanged()
})
function invalidateDownloadPermission({ permissions }) {
  if (permissions?.includes('downloads')) download.invalidate()
}
chrome.permissions?.onRemoved?.addListener(invalidateDownloadPermission)
chrome.permissions?.onAdded?.addListener(invalidateDownloadPermission)
function initialize(refreshFiltering = false) {
  void protection.initialize()
  if (refreshFiltering) void filtering.refresh()
  else void filtering.initialize()
}
chrome.runtime.onInstalled.addListener(() => initialize(true))
chrome.runtime.onStartup.addListener(() => initialize())

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id !== chrome.runtime.id) return
  // 배열이나 객체가 문자열로 강제 변환되어 핸들러 이름과 일치하지 않도록 한다.
  const type = message?.type
  if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) return
  // 설정 페이지는 목록 편집에 필요한 작업만 허용한다.
  if (sender.url === optionsUrl) {
    if (!optionsMessages.has(type)) return
    if (type === 'getEditorSettings' ? Object.keys(message).length !== 1
      : !message.value || !message.expected || typeof message.value !== 'object' ||
        typeof message.expected !== 'object' || Array.isArray(message.value) || Array.isArray(message.expected)) return
  } else if (sender.url !== popupUrl || type === 'getEditorSettings') return
  if (downloadMessages.has(type)) {
    const writes = type === 'setDownloadEnabled'
    if (Object.keys(message).length !== (writes ? 2 : 1) ||
        (writes && typeof message.value !== 'boolean')) return
    if (sender.tab?.incognito || chrome.extension?.inIncognitoContext) {
      sendResponse({ ok: true, data: type === 'inspectDownloads'
        ? { status: 'excluded' } : { enabled: false, permission: 'missing' } })
      return
    }
  }
  // 동기 예외와 비동기 실패를 같은 응답 형식으로 처리한다.
  let activityStatus
  const operation = Promise.resolve().then(() => handlers[type](message, status => { activityStatus = status }))

  // API 오류 메시지에 포함될 수 있는 탭 정보는 UI나 로그로 전달하지 않는다.
  operation.then(
    data => sendResponse({ ok: true, data, ...(activityStatus ? { activity: activityStatus } : {}) }),
    () => sendResponse({ ok: false, ...(activityStatus ? { activity: activityStatus } : {}) })
  )
  return true
})

// 이벤트가 중단된 직후 다시 깨어나도 저장 의도와 실제 브라우저 규칙을 확인한다.
initialize()
