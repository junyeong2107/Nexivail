import { inspectActiveTab } from './inspection.mjs'
import { createRuleManager } from './rule-manager.mjs'
import { createSettingsStore, PROTECTION_ENABLED_KEY } from '../storage/settings.mjs'

const settings = createSettingsStore(chrome.storage.local)
const protection = createRuleManager(chrome.declarativeNetRequest, settings)
const popupUrl = chrome.runtime.getURL('popup/index.html')
const handlers = {
  async inspect(message) {
    const [inspection, protectionState] = await Promise.all([
      inspectActiveTab(chrome.tabs, settings, { includeDomainLists: message.includeDomainLists !== false }),
      protection.getStatus()
    ])
    return { ...inspection, protection: protectionState }
  },
  setHostSignals: message => settings.setHostSignals(message.value),
  setDomainLists: message => protection.setDomainLists(message.value),
  setProtectionEnabled: message => protection.setEnabled(message.value),
  refreshProtection: () => protection.refresh()
}

// Worker가 중지 후 다시 시작되어도 이벤트를 받을 수 있도록 최상위에서 등록한다.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  const listsChanged = Object.hasOwn(changes, 'domainLists')
  if (listsChanged) settings.invalidateDomainLists()
  if (listsChanged || Object.hasOwn(changes, PROTECTION_ENABLED_KEY)) void protection.settingsChanged()
})
chrome.runtime.onInstalled.addListener(() => { void protection.refresh() })
chrome.runtime.onStartup.addListener(() => { void protection.refresh() })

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
void protection.refresh()
