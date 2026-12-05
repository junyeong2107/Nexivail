import { analyzeDownload } from '../core/download-analyzer.mjs'

export const DOWNLOAD_ENABLED_KEY = 'downloadEnabled'
const LIMIT = 10
const DAY = 24 * 60 * 60 * 1000
const OPTIONAL_DOWNLOADS = { permissions: ['downloads'] }

export function createDownloadInspection({ storage, permissions, getDownloads, clock = Date.now }) {
  let revision = 0
  let running = false
  let writing = false

  async function status() {
    let enabled = false
    try {
      enabled = (await storage.get(DOWNLOAD_ENABLED_KEY))[DOWNLOAD_ENABLED_KEY] === true
      const granted = await permissions.contains(OPTIONAL_DOWNLOADS)
      return { enabled, permission: granted === true ? 'granted' : granted === false ? 'missing' : 'unknown' }
    } catch {
      return { enabled, permission: 'unknown' }
    }
  }

  async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean' || writing) throw TypeError('Invalid download preference change')
    writing = true
    revision++
    try {
      if (!enabled || await permissions.contains(OPTIONAL_DOWNLOADS) === true) {
        await storage.set({ [DOWNLOAD_ENABLED_KEY]: enabled })
      }
      return await status()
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
      const current = await status()
      return stable() && current.enabled && current.permission === 'granted'
    }
    try {
      const current = await status()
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
