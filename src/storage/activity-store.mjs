export const ACTIVITY_KEY = 'protectionActivity'
const MAX_BYTES = 32 * 1024
const MINUTE = 60_000
const RETENTION = 7 * 24 * 60 * MINUTE
const TYPES = new Set(['domainOn', 'domainOff', 'blockList', 'exceptionList', 'ads', 'trackers', 'siteExceptions',
  'privacy', 'download', 'domainRefresh', 'filteringRefresh', 'domainListsSave', 'filteringSave'])
const OUTCOMES = new Set(['success', 'failed', 'partial', 'pending', 'unverified', 'saved'])
const STATE_KEYS = ['version', 'enabled', 'generation', 'entries']
const ENTRY_KEYS = ['timestamp', 'type', 'outcome']
const EVENT_KEYS = ['type', 'outcome']
const longestCode = codes => Math.max(...[...codes].map(code => {
  // JSON 이스케이프 및 다중 바이트가 없는 고정 코드만 크기 계산에 포함한다.
  if (!/^[A-Za-z]+$/.test(code)) throw TypeError('Invalid activity code')
  return code.length
}))
const STATE_BYTES = '{"version":1,"enabled":false,"generation":"","entries":[]}'.length + 36
const ENTRY_BYTES = '{"timestamp":,"type":"","outcome":""}'.length + String(Number.MAX_SAFE_INTEGER).length +
  longestCode(TYPES) + longestCode(OUTCOMES)
const MAX_RECORDS = Math.min(200, Math.floor((MAX_BYTES - STATE_BYTES + 1) / (ENTRY_BYTES + 1)))
export const ACTIVITY_MAX_JSON_BYTES = STATE_BYTES + MAX_RECORDS * (ENTRY_BYTES + 1) - 1

function onlyKeys(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length) return false
  for (const key of keys) if (!Object.hasOwn(value, key)) return false
  return true
}

function validState(state) {
  return onlyKeys(state, STATE_KEYS) && state.version === 1 &&
    typeof state.enabled === 'boolean' && typeof state.generation === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(state.generation) && Array.isArray(state.entries)
}

const allowed = entry => TYPES.has(entry.type) && OUTCOMES.has(entry.outcome)
const newState = enabled => ({ version: 1, enabled, generation: crypto.randomUUID(), entries: [] })

function sanitize(state, now) {
  const raw = state.entries
  if (!state.enabled) return raw.length ? { state: { ...state, entries: [] }, damaged: true } : { state, damaged: false }
  const count = Math.min(MAX_RECORDS, raw.length)
  let damaged = raw.length > MAX_RECORDS
  let filtered
  for (let i = 0; i < count; i++) {
    const entry = raw[i]
    const valid = onlyKeys(entry, ENTRY_KEYS) && allowed(entry) &&
      Number.isSafeInteger(entry.timestamp) && entry.timestamp > 0 && entry.timestamp % MINUTE === 0
    damaged ||= !valid
    // 검증에 통과한 정상 배열은 복사하지 않는다. 미래 시각은 보존 기간 밖의 기록처럼 정리한다.
    if (!valid || entry.timestamp > now || entry.timestamp <= now - RETENTION) filtered ??= raw.slice(0, i)
    else filtered?.push(entry)
  }
  if (!filtered && count === raw.length) return { state, damaged }
  return { state: { ...state, entries: filtered ?? raw.slice(0, count) }, damaged }
}

const summary = (state, damaged = false) => ({
  enabled: state?.enabled === true, damaged, count: state?.entries.length ?? 0,
  entries: state?.entries.slice(0, 20) ?? []
})

export function createActivityStore(area, clock = Date.now) {
  let tail = Promise.resolve()
  let pending = 0

  function serialize(operation, reserve = false) {
    // 기존 순서를 유지하면서 삭제와 비활성화에만 사용할 두 자리를 남긴다.
    if (pending >= (reserve ? 26 : 24)) return Promise.reject(Error('Activity queue full'))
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
          !events.every(entry => onlyKeys(entry, EVENT_KEYS) && allowed(entry))) throw TypeError('Invalid activity')
      const stored = await read()
      // 지연된 이벤트나 메모리가 아닌 현재 저장 세대를 검증한다. 삭제 이전 작업은 다시 쓰지 않는다.
      if (!validState(stored) || !stored.enabled || stored.generation !== generation) return false
      const now = clock()
      const { state } = sanitize(stored, now)
      const timestamp = Math.floor(now / MINUTE) * MINUTE
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return false
      const entries = [...events.map(({ type, outcome }) => ({ timestamp, type, outcome })), ...state.entries]
      if (entries.length > MAX_RECORDS) entries.length = MAX_RECORDS
      await write({ ...state, entries })
      return true
    }),
    view: () => serialize(async () => {
      const stored = await read()
      if (!validState(stored)) return summary(null, stored !== undefined)
      const { state, damaged } = sanitize(stored, clock())
      if (state !== stored) await write(state)
      return summary(state, damaged)
    }),
    setEnabled: enabled => serialize(async () => {
      if (typeof enabled !== 'boolean') throw TypeError('Invalid activity setting')
      const stored = await read()
      if (enabled && validState(stored) && stored.enabled) {
        const { state, damaged } = sanitize(stored, clock())
        if (state !== stored) await write(state)
        return summary(state, damaged)
      }
      const state = newState(enabled)
      await write(state)
      return summary(state)
    }, enabled === false),
    clear: () => serialize(async () => {
      const stored = await read()
      const state = newState(validState(stored) && stored.enabled)
      await write(state)
      return summary(state)
    }, true)
  }
}
