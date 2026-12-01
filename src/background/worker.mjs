import { inspectActiveTab } from './inspection.mjs'
import { createSettingsStore } from '../storage/settings.mjs'

const settings = createSettingsStore(chrome.storage.local)
const popupUrl = chrome.runtime.getURL('popup/index.html')
const handlers = {
  inspect: message => inspectActiveTab(chrome.tabs, settings, { includeDomainLists: message.includeDomainLists !== false }),
  setHostSignals: message => settings.setHostSignals(message.value),
  setDomainLists: message => settings.setDomainLists(message.value)
}

// Worker가 중지 후 다시 시작되어도 이벤트를 받을 수 있도록 최상위에서 등록한다.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && Object.hasOwn(changes, 'domainLists')) settings.invalidateDomainLists()
})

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
