import { normalizeWebUrl } from '../core/domain-validator.mjs'
import { analyzePrivacy } from '../core/privacy-analyzer.mjs'
import { collectPrivacy } from '../content/privacy-inspector.mjs'

const activeTab = async tabs => (await tabs.query({ active: true, lastFocusedWindow: true }))[0]
const sameTab = (initial, current) => current?.id === initial.id && current.windowId === initial.windowId &&
  current.url === initial.url && (!current.pendingUrl || current.pendingUrl === current.url)
const mainFrame = result => Array.isArray(result) && result.length === 1 && result[0]?.frameId === 0 &&
  typeof result[0].documentId === 'string' && result[0].documentId.length > 0 && result[0].documentId.length <= 64
  ? result[0] : null

export function createPrivacyInspection(tabs, scripting) {
  let running = false
  return async ({ beforeDelivery } = {}) => {
    if (running) return { status: 'busy' }
    running = true
    let initial
    let changed = false
    const onActivated = info => {
      if (info.windowId === initial.windowId && info.tabId !== initial.id) changed = true
    }
    const onUpdated = (id, info) => {
      if (id === initial.id && (info.status === 'loading' || info.url !== undefined)) changed = true
    }
    const onRemoved = id => { if (id === initial.id) changed = true }
    try {
      initial = await activeTab(tabs)
      if (!Number.isInteger(initial?.id) || !initial.url) return { status: 'unavailable' }
      if (initial.pendingUrl && initial.pendingUrl !== initial.url) return { status: 'changed' }
      const page = normalizeWebUrl(initial.url)
      if (page.status !== 'ok') return { status: 'unsupported' }
      tabs.onActivated?.addListener(onActivated)
      tabs.onUpdated?.addListener(onUpdated)
      tabs.onRemoved?.addListener(onRemoved)
      const injection = { target: { tabId: initial.id, frameIds: [0] }, world: 'ISOLATED' }
      const scanned = mainFrame(await scripting.executeScript({ ...injection, func: collectPrivacy }))
      if (!scanned) return { status: 'failed' }
      // 같은 URL로 문서를 교체한 경우도 식별자로 거른다. 확인 주입은 DOM을 읽지 않는다.
      if (changed) return { status: 'changed' }
      const confirmsDocument = async () => {
        const frame = mainFrame(await scripting.executeScript({ ...injection, func: () => true }))
        return frame?.result === true && frame.documentId === scanned.documentId
      }
      if (!await confirmsDocument() || !sameTab(initial, await activeTab(tabs)) || changed) return { status: 'changed' }
      const result = analyzePrivacy({ hostname: page.hostname, scheme: page.url.protocol.slice(0, -1) }, scanned.result)
      // 기록 저장을 기다리는 동안에도 탐색·종료를 감시하고 응답 직전에 활성 탭을 다시 확인한다.
      if (beforeDelivery) {
        await beforeDelivery(() => changed ? { status: 'changed' } : result)
        // 같은 주소로 바뀐 문서의 이벤트가 늦어도 검사 결과를 전달하지 않는다.
        if (!changed && (!await confirmsDocument().catch(() => false) ||
            !sameTab(initial, await activeTab(tabs)))) changed = true
      }
      return changed ? { status: 'changed' } : result
    } catch {
      return { status: changed ? 'changed' : 'denied' }
    } finally {
      tabs.onActivated?.removeListener(onActivated)
      tabs.onUpdated?.removeListener(onUpdated)
      tabs.onRemoved?.removeListener(onRemoved)
      running = false
    }
  }
}
