const DOWNLOADS_PERMISSION = { permissions: ['downloads'] }
const SCAN_STATES = new Set(['disabled', 'permission', 'failed', 'busy', 'changed', 'excluded', 'empty', 'partial', 'complete'])
const FILE_KINDS = new Set(['executable', 'script', 'shortcut', 'macro', 'archive', 'document', 'other', 'unknown'])
const CHROME_STATES = new Set(['file', 'url', 'content', 'uncommon', 'host', 'unwanted', 'accepted', 'safe', 'warning', 'pending', 'unknown'])
const LEVELS = new Set(['high', 'moderate', 'low', 'unavailable'])
const RESULT_STATES = new Set(['empty', 'partial', 'complete'])
const SIGNALS = new Set(['executable', 'script', 'shortcut', 'macro', 'doubleExtension', 'bidiFilename',
  'mimeMismatch', 'httpDownload', 'publicIpHost', 'loopbackHost', 'crossSiteRedirect', 'downgrade', 'originChanged'])

export function mountDownloads({ request, message }) {
  const home = document.getElementById('home-downloads')
  const status = document.getElementById('download-state')
  const error = document.getElementById('download-error')
  const enable = document.getElementById('download-enable')
  const disable = document.getElementById('download-disable')
  const retry = document.getElementById('download-retry')
  const inspect = document.getElementById('download-inspect')
  const scanStatus = document.getElementById('download-scan-state')
  const results = document.getElementById('download-items')
  const excluded = chrome.extension?.inIncognitoContext === true
  let view
  let configuration
  let loading = false
  let change
  let scanning = false
  let statusGeneration = 0
  let scanGeneration = 0

  function renderStatus() {
    const permission = configuration?.permission
    const enabled = configuration?.enabled === true
    const available = enabled && permission === 'granted'
    let state = 'unknown'
    if (excluded) state = 'excluded'
    else if (change) state = change
    else if (loading) state = 'loading'
    else if (available) state = 'enabled'
    else if (enabled && permission === 'missing') state = 'missing'
    else if (!enabled && permission === 'granted') state = 'offGranted'
    else if (!enabled && permission === 'missing') state = 'off'

    home.textContent = status.textContent = message(`downloadStatus_${state}`)
    disable.textContent = message(enabled ? 'downloadDisable' : 'downloadReleaseAccess')
    enable.hidden = excluded || available || permission === 'unknown' || !configuration
    disable.hidden = excluded || (!enabled && permission !== 'granted')
    retry.hidden = state !== 'unknown'
    inspect.hidden = !available
    enable.disabled = disable.disabled = retry.disabled = loading || Boolean(change)
    inspect.disabled = loading || Boolean(change) || scanning || !available
  }

  async function readStatus() {
    if (excluded || change || (view !== 'home' && view !== 'protection')) {
      renderStatus()
      return
    }
    const generation = ++statusGeneration
    loading = true
    renderStatus()
    try {
      const result = await request('getDownloadStatus')
      if (generation === statusGeneration) configuration = result
    } catch {
      if (generation === statusGeneration) configuration = undefined
    } finally {
      if (generation === statusGeneration) {
        loading = false
        renderStatus()
      }
    }
  }

  function clearScan() {
    // 화면을 벗어나거나 권한이 바뀌면 대기하던 응답도 그리지 않는다.
    scanGeneration++
    scanStatus.textContent = ''
    results.replaceChildren()
    results.hidden = true
  }

  function showError(key) {
    error.textContent = key ? message(key) : ''
    error.hidden = !key
  }

  function beginChange(operation) {
    statusGeneration++
    loading = false
    change = operation
    clearScan()
    showError()
    renderStatus()
  }

  enable.addEventListener('click', async () => {
    if (view !== 'protection' || enable.disabled || enable.hidden) return
    beginChange('enabling')
    try {
      // Chrome 권한 요청은 클릭에서 직접 시작해야 한다.
      const approved = await chrome.permissions.request(DOWNLOADS_PERMISSION)
      if (approved) {
        configuration = await request('setDownloadEnabled', { value: true })
        if (!configuration.enabled || configuration.permission !== 'granted') showError('downloadEnableFailed')
      } else {
        showError('downloadPermissionDeclined')
      }
    } catch {
      showError('downloadEnableFailed')
    } finally {
      change = undefined
      await readStatus()
    }
  })

  disable.addEventListener('click', async () => {
    if (view !== 'protection' || disable.disabled || disable.hidden) return
    beginChange('disabling')
    try {
      // 먼저 설정을 끄고 나서 선택 권한을 제거한다.
      configuration = await request('setDownloadEnabled', { value: false })
      if (configuration.enabled) throw new Error('Download settings still enabled')
      if (configuration.permission !== 'missing') {
        try {
          if (!await chrome.permissions.remove(DOWNLOADS_PERMISSION)) showError('downloadPermissionRemoveFailed')
        } catch {
          showError('downloadPermissionRemoveFailed')
        }
      }
    } catch {
      showError('downloadDisableFailed')
    } finally {
      change = undefined
      await readStatus()
    }
  })

  retry.addEventListener('click', () => readStatus())

  function renderScan(response) {
    const state = SCAN_STATES.has(response?.status) ? response.status : 'failed'
    if (!RESULT_STATES.has(state)) {
      scanStatus.textContent = message(`downloadScan_${state}`)
      return
    }
    const items = state !== 'empty' && Array.isArray(response.items)
      ? response.items.slice(0, 10).filter(item => item && typeof item === 'object') : []
    scanStatus.textContent = message(`downloadScan_${state}`, String(items.length))
    // 브라우저가 반환한 원본 다운로드 값 대신 검증된 범주만 표시한다.
    for (const { kind, chrome: chromeState, level, partial, signals } of items) {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = message(`downloadKind_${FILE_KINDS.has(kind) ? kind : 'unknown'}`)
      const browser = document.createElement('p')
      browser.textContent = message(`downloadChrome_${CHROME_STATES.has(chromeState) ? chromeState : 'unknown'}`)
      const warning = document.createElement('p')
      warning.className = 'download-risk'
      const displayLevel = LEVELS.has(level) ? level : 'unavailable'
      row.dataset.level = displayLevel
      warning.textContent = message(`downloadLevel_${displayLevel}`)
      row.append(title, browser, warning)
      const clues = document.createElement('ul')
      const safeSignals = Array.isArray(signals) ? signals.slice(0, SIGNALS.size).filter(code => SIGNALS.has(code)) : []
      for (const code of safeSignals) {
        const clue = document.createElement('li')
        clue.textContent = message(`downloadSignal_${code}`)
        clues.append(clue)
      }
      if (clues.childElementCount) row.append(clues)
      if (partial === true) {
        const limit = document.createElement('p')
        limit.className = 'hint'
        limit.textContent = message('downloadItemPartial')
        row.append(limit)
      }
      results.append(row)
    }
    results.hidden = !results.childElementCount
  }

  inspect.addEventListener('click', async () => {
    if (view !== 'protection' || inspect.disabled) return
    clearScan()
    const generation = scanGeneration
    scanning = true
    scanStatus.textContent = message('downloadScan_running')
    renderStatus()
    try {
      const response = await request('inspectDownloads')
      if (generation === scanGeneration) renderScan(response)
    } catch {
      if (generation === scanGeneration) scanStatus.textContent = message('downloadScan_failed')
    } finally {
      scanning = false
      renderStatus()
    }
  })

  function refreshAfterChange() {
    clearScan()
    void readStatus()
  }
  function onPermissionChange(change) {
    if (change.permissions?.includes('downloads')) refreshAfterChange()
  }
  chrome.permissions.onAdded.addListener(onPermissionChange)
  chrome.permissions.onRemoved.addListener(onPermissionChange)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, 'downloadEnabled')) refreshAfterChange()
  })

  return {
    showView(next) {
      if (view === 'protection' && next !== 'protection') clearScan()
      view = next
      void readStatus()
    },
    refreshStatus: readStatus
  }
}
