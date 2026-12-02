import { inspectActiveTab } from './inspection.mjs'
import { createPrivacyInspection } from './privacy-inspection.mjs'
import { createRuleManager } from './rule-manager.mjs'
import { createFilteringManager } from './filtering-manager.mjs'
import { createSettingsStore, FILTERING_SETTINGS_KEY, PROTECTION_AWAITING_LISTS_KEY, PROTECTION_ENABLED_KEY } from '../storage/settings.mjs'

const settings = createSettingsStore(chrome.storage.local)
const protection = createRuleManager(chrome.declarativeNetRequest, settings)
const filtering = createFilteringManager(chrome.declarativeNetRequest, settings)
const inspectPrivacy = createPrivacyInspection(chrome.tabs, chrome.scripting)
const popupUrl = chrome.runtime.getURL('popup/index.html')
const handlers = {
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
  inspectPrivacy,
  setHostSignals: message => settings.setHostSignals(message.value),
  setDomainLists: message => protection.setDomainLists(message.value),
  setProtectionEnabled: message => protection.setEnabled(message.value),
  refreshProtection: () => protection.refresh(),
  getFilteringStatus: message => filtering.readStatus(message.includeExceptions === true),
  setFilteringSettings: message => filtering.save(message.value),
  refreshFiltering: async message => {
    await filtering.refresh()
    return filtering.readStatus(message.includeExceptions === true)
  }
}

// Worker가 중지 후 다시 시작되어도 이벤트를 받을 수 있도록 최상위에서 등록한다.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  const listsChanged = Object.hasOwn(changes, 'domainLists')
  if (listsChanged) settings.invalidateDomainLists()
  if (listsChanged || Object.hasOwn(changes, PROTECTION_ENABLED_KEY) ||
      Object.hasOwn(changes, PROTECTION_AWAITING_LISTS_KEY)) void protection.settingsChanged()
  if (Object.hasOwn(changes, FILTERING_SETTINGS_KEY)) void filtering.settingsChanged()
})
function initialize(refreshFiltering = false) {
  void protection.initialize()
  if (refreshFiltering) void filtering.refresh()
  else void filtering.initialize()
}
chrome.runtime.onInstalled.addListener(() => initialize(true))
chrome.runtime.onStartup.addListener(() => initialize())

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id !== chrome.runtime.id || sender.url !== popupUrl) return
  // 배열이나 객체가 문자열로 강제 변환되어 핸들러 이름과 일치하지 않도록 한다.
  const type = message?.type
  if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) return
  // 동기 예외와 비동기 실패를 같은 응답 형식으로 처리한다.
  const operation = Promise.resolve().then(() => handlers[type](message))

  // API 오류 메시지에 포함될 수 있는 탭 정보는 UI나 로그로 전달하지 않는다.
  operation.then(
    data => sendResponse({ ok: true, data }),
    () => sendResponse({ ok: false })
  )
  return true
})

// 이벤트가 중단된 직후 다시 깨어나도 저장 의도와 실제 브라우저 규칙을 확인한다.
initialize()
