import { inspectActiveTab } from './inspection.mjs'
import { createSettingsStore } from '../storage/settings.mjs'

const settings = createSettingsStore(chrome.storage.local)
const popupUrl = chrome.runtime.getURL('popup/index.html')
const handlers = {
  inspect: () => inspectActiveTab(chrome.tabs, settings),
  setHostSignals: message => settings.setHostSignals(message.value),
  setDomainLists: message => settings.setDomainLists(message.value)
}

// Worker가 중지 후 다시 시작되어도 이벤트를 받을 수 있도록 최상위에서 등록한다.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl) return
  if (!Object.hasOwn(handlers, message?.type)) return
  const operation = handlers[message.type](message)

  // API 오류 메시지에 포함될 수 있는 탭 정보는 UI나 로그로 전달하지 않는다.
  operation.then(
    data => sendResponse({ ok: true, data }),
    () => sendResponse({ ok: false })
  )
  return true
})
