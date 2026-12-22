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

// 검사 기록의 완료 코드는 내부 분석 시점을 뜻한다. App의 최종 전달 여부는 별도 검사 응답으로 판단한다.
export function privacyOutcome({ status }) {
  if (status === 'complete') return 'success'
  if (status === 'partial') return 'partial'
  if (status === 'denied' || status === 'failed') return 'failed'
  return status === 'busy' ? 'pending' : 'unverified'
}

export function downloadOutcome({ status }) {
  if (status === 'complete' || status === 'empty') return 'success'
  if (status === 'partial' || status === 'failed') return status
}

export function createActivityRecorder(store) {
  return async (operation, failureType, notify) => {
    const ticket = (async () => {
      try {
        return await store.begin()
      } catch {
        notify('failed')
        return null
      }
    })()

    let events
    let finished = false
    // 저장소에는 도메인 목록이나 실제 검사 결과 대신 작업 코드만 전달한다.
    const observe = (types, outcome) => {
      try {
        const kinds = typeof types === 'function' ? types() : types
        events = kinds.map(type => ({ type, outcome: typeof outcome === 'function' ? outcome(type) : outcome }))
      } catch {
        events = undefined
        notify('failed')
      }
    }
    async function finish(beforeWrite) {
      if (finished) return
      finished = true
      const generation = await ticket
      if (!generation) return
      try {
        beforeWrite?.()
        if (events?.length && await store.append(generation, events)) notify('saved')
      } catch {
        notify('failed')
      }
    }
    // 기록 조회가 막혀 있어도 검사 대상 탭 확인과 보호 적용을 즉시 시작한다.
    let result
    try {
      result = await operation(observe, finish)
    } catch (error) {
      events = failureType ? [{ type: failureType, outcome: 'failed' }] : []
      await finish()
      throw error
    }
    await finish()
    return result
  }
}
