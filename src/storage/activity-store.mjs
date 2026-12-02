export const ACTIVITY_KEY = 'protectionActivity'
const MAX_RECORDS = 200
const MAX_BYTES = 32 * 1024
const MINUTE = 60_000
const RETENTION = 7 * 24 * 60 * MINUTE
const TYPES = new Set(['domainOn', 'domainOff', 'blockList', 'exceptionList', 'ads', 'trackers', 'siteExceptions',
  'privacy', 'domainRefresh', 'filteringRefresh', 'domainListsSave', 'filteringSave'])
const OUTCOMES = new Set(['success', 'failed', 'partial', 'pending', 'unverified', 'saved'])
const encoder = new TextEncoder()

function onlyKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function validState(state) {
  return onlyKeys(state, ['version', 'enabled', 'generation', 'entries']) && state.version === 1 &&
    typeof state.enabled === 'boolean' && typeof state.generation === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(state.generation) && Array.isArray(state.entries)
}

const allowed = entry => TYPES.has(entry.type) && OUTCOMES.has(entry.outcome)
const newState = enabled => ({ version: 1, enabled, generation: crypto.randomUUID(), entries: [] })

function bounded(state) {
  // 먼저 개수 제한을 적용해 손상 데이터까지 전체 직렬화하지 않는다.
  if (state.entries.length > MAX_RECORDS) state.entries.length = MAX_RECORDS
  while (encoder.encode(JSON.stringify(state)).byteLength > MAX_BYTES) state.entries.pop()
  return state
}

function sanitize(state, now) {
  const entries = []
  let damaged = state.entries.length > MAX_RECORDS || (!state.enabled && state.entries.length > 0)
  if (state.enabled) {
    for (let i = 0; i < Math.min(MAX_RECORDS, state.entries.length); i++) {
      const entry = state.entries[i]
      if (!onlyKeys(entry, ['timestamp', 'type', 'outcome']) || !allowed(entry) ||
          !Number.isSafeInteger(entry.timestamp) || entry.timestamp <= 0 || entry.timestamp % MINUTE !== 0) {
        damaged = true
        continue
      }
      // 시계가 뒤로 이동한 뒤 미래가 된 기록도 결과에 포함하지 않는다.
      if (entry.timestamp > now || entry.timestamp <= now - RETENTION) continue
      entries.push(entry)
    }
  }
  return { state: { ...state, entries }, damaged }
}

const summary = (state, damaged = false) => ({
  enabled: state?.enabled === true, damaged, count: state?.entries.length ?? 0,
  entries: state?.entries.slice(0, 20) ?? []
})

export function createActivityStore(area, clock = Date.now) {
  let tail = Promise.resolve()
  let pending = 0

  function serialize(operation) {
    if (pending === 24) return Promise.reject(Error('Activity queue full'))
    pending++
    const job = tail.then(operation).finally(() => { pending-- })
    tail = job.catch(() => {})
    return job
  }

  const read = async () => (await area.get(ACTIVITY_KEY))[ACTIVITY_KEY]
  const write = state => area.set({ [ACTIVITY_KEY]: state })

  return {
    begin: () => serialize(async () => {
      const state = await read()
      return validState(state) && state.enabled ? state.generation : null
    }),
    append: (generation, events) => serialize(async () => {
      if (!Array.isArray(events) || events.length < 1 || events.length > 3 ||
          !events.every(entry => onlyKeys(entry, ['type', 'outcome']) && allowed(entry))) throw TypeError('Invalid activity')
      const stored = await read()
      // 지연된 이벤트나 메모리가 아닌 현재 저장 세대를 검증한다. 삭제 이전 작업은 다시 쓰지 않는다.
      if (!validState(stored) || !stored.enabled || stored.generation !== generation) return false
      const now = clock()
      const { state } = sanitize(stored, now)
      const timestamp = Math.floor(now / MINUTE) * MINUTE
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return false
      state.entries.unshift(...events.map(({ type, outcome }) => ({ timestamp, type, outcome })))
      await write(bounded(state))
      return true
    }),
    view: () => serialize(async () => {
      const stored = await read()
      if (!validState(stored)) return summary(null, stored !== undefined)
      const { state, damaged } = sanitize(stored, clock())
      bounded(state)
      if (state.entries.length !== stored.entries.length) await write(state)
      return summary(state, damaged)
    }),
    setEnabled: enabled => serialize(async () => {
      if (typeof enabled !== 'boolean') throw TypeError('Invalid activity setting')
      const stored = await read()
      if (enabled && validState(stored) && stored.enabled) {
        const { state, damaged } = sanitize(stored, clock())
        bounded(state)
        if (state.entries.length !== stored.entries.length) await write(state)
        return summary(state, damaged)
      }
      const state = newState(enabled)
      await write(state)
      return summary(state)
    }),
    clear: () => serialize(async () => {
      const stored = await read()
      const state = newState(validState(stored) && stored.enabled)
      await write(state)
      return summary(state)
    })
  }
}
