import { analyzeDownload } from '../core/download-analyzer.mjs'

export const DOWNLOAD_ENABLED_KEY = 'downloadEnabled'
const LIMIT = 10
const DAY = 24 * 60 * 60 * 1000
const OPTIONAL_DOWNLOADS = { permissions: ['downloads'] }

export function createDownloadInspection({ storage, permissions, getDownloads, clock = Date.now }) {
  let revision = 0
  let running = false
  let writing = false

  async function readStatus() {
    let enabled = false
    try {
      enabled = (await storage.get(DOWNLOAD_ENABLED_KEY))[DOWNLOAD_ENABLED_KEY] === true
      const granted = await permissions.contains(OPTIONAL_DOWNLOADS)
      return { enabled, permission: granted === true ? 'granted' : granted === false ? 'missing' : 'unknown' }
    } catch {
      return { enabled, permission: 'unknown' }
    }
  }

  async function status() {
    // 상태 응답이 늦어져도 이전 설정이나 권한을 현재 상태로 표시하지 않는다.
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = revision
      const result = await readStatus()
      if (started === revision) return result
    }
    return { enabled: false, permission: 'unknown' }
  }

  async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean' || writing) throw TypeError('Invalid download preference change')
    writing = true
    revision++
    try {
      if (enabled) {
        if (await permissions.contains(OPTIONAL_DOWNLOADS) === true) {
          await storage.set({ [DOWNLOAD_ENABLED_KEY]: true })
        }
        return await status()
      }
      // 팝업이 닫혀도 Worker가 비활성화 저장 뒤 권한 제거를 수행한다.
      await storage.set({ [DOWNLOAD_ENABLED_KEY]: false })
      try {
        await permissions.remove(OPTIONAL_DOWNLOADS)
      } catch {
        // 제거가 실패했어도 사용자가 요청한 비활성 설정을 복구하지 않는다.
      }
      const current = await status()
      return current.permission === 'missing' ? current : { ...current, removalFailed: true }
    } finally {
      writing = false
    }
  }

  async function inspect({ beforeDelivery } = {}) {
    if (running || writing) return { status: 'busy' }
    running = true
    const started = revision
    const stable = () => started === revision && !writing
    async function stillAllowed() {
      if (!stable()) return false
      const current = await readStatus()
      return stable() && current.enabled && current.permission === 'granted'
    }
    try {
      const current = await readStatus()
      if (!stable()) return { status: 'changed' }
      if (current.permission === 'unknown') return { status: 'failed' }
      if (!current.enabled) return { status: 'disabled' }
      if (current.permission !== 'granted') return { status: 'permission' }
      const now = clock()
      const earliest = now - DAY
      // Chrome에서 먼저 범위를 좁힌 뒤 원본 결과를 고정 코드로 축소한다.
      const found = await getDownloads().search({
        limit: LIMIT, startedAfter: new Date(earliest).toISOString(), orderBy: ['-startTime']
      })
      if (!await stillAllowed()) return { status: 'changed' }
      if (!Array.isArray(found)) return { status: 'failed' }
      const items = []
      let partial = found.length > LIMIT
      for (let index = 0; index < Math.min(LIMIT, found.length); index++) {
        const item = found[index]
        if (item?.incognito === true) continue
        const time = typeof item?.startTime === 'string' && item.startTime.length <= 40
          ? Date.parse(item.startTime) : NaN
        if (item?.incognito !== false || !Number.isFinite(time) || time < earliest || time > now) {
          partial = true
          continue
        }
        const result = analyzeDownload(item)
        partial ||= result.partial
        items.push(result)
      }
      const result = { status: partial ? 'partial' : items.length ? 'complete' : 'empty', items }
      if (beforeDelivery) {
        await beforeDelivery(result)
        if (!await stillAllowed()) return { status: 'changed' }
      }
      return result
    } catch {
      return { status: stable() ? 'failed' : 'changed' }
    } finally {
      running = false
    }
  }

  return { status, setEnabled, inspect, invalidate() { revision++ } }
}
