const sameList = (before, after) => before.size === after.length && after.every(host => before.has(host))
export function domainListChanges(before, after) {
  const { blocked, exceptions } = before.verifiedLists
  return [
    ...(blocked.status === 'partial' || blocked.status === 'invalid' || !sameList(blocked.domains, after.blockedDomains) ? ['blockList'] : []),
    ...(exceptions.status === 'partial' || exceptions.status === 'invalid' || !sameList(exceptions.domains, after.exceptionDomains) ? ['exceptionList'] : [])
  ]
}

export function filteringChanges(before, after) {
  return [
    ...(before.adBlockingEnabled !== after.adBlockingEnabled ? ['ads'] : []),
    ...(before.trackerBlockingEnabled !== after.trackerBlockingEnabled ? ['trackers'] : []),
    ...(before.exceptions.length !== after.exceptions.length ||
      before.exceptions.some((value, index) => value !== after.exceptions[index]) ? ['siteExceptions'] : [])
  ]
}

export function protectionOutcome({ state }, listChange = false) {
  if (state === 'active' || state === 'enabledEmpty') return 'success'
  if (state === 'disabled') return listChange ? 'saved' : 'success'
  if (state === 'updating') return 'pending'
  if (state === 'updateFailed' || state === 'quotaExceeded' || state === 'unsupportedRule') return 'failed'
  return 'unverified'
}

export function filteringOutcome({ state, enabled, exceptionsApplied }, type) {
  if (state === 'ready' && exceptionsApplied === true) return type === 'siteExceptions' && enabled?.length === 0 ? 'saved' : 'success'
  if (state === 'updating') return 'pending'
  return state === 'failed' ? 'failed' : 'unverified'
}

export function privacyOutcome({ status }) {
  if (status === 'complete') return 'success'
  if (status === 'partial') return 'partial'
  if (status === 'denied' || status === 'failed') return 'failed'
  return status === 'busy' ? 'pending' : 'unverified'
}

export function createActivityRecorder(store) {
  return async (operation, failureType, notify) => {
    let generation
    try {
      generation = await store.begin()
    } catch {
      notify('failed')
    }

    let events
    // 저장소에는 도메인 목록이나 실제 검사 결과 대신 작업 코드만 전달한다.
    const observe = generation ? (types, outcome) => {
      events = types.map(type => ({ type, outcome: typeof outcome === 'function' ? outcome(type) : outcome }))
    } : undefined
    async function finish() {
      if (!generation || !events?.length) return
      try {
        if (await store.append(generation, events)) notify('saved')
      } catch {
        notify('failed')
      }
    }
    try {
      const result = await operation(observe)
      await finish()
      return result
    } catch (error) {
      events = failureType ? [{ type: failureType, outcome: 'failed' }] : []
      await finish()
      throw error
    }
  }
}
