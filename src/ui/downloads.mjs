const DOWNLOADS_PERMISSION = { permissions: ['downloads'] }
const STATUS_ATTEMPTS = 2
const SCAN_STATES = new Set(['disabled', 'permission', 'failed', 'busy', 'changed', 'excluded', 'empty', 'partial', 'complete'])
const FILE_KINDS = new Set(['executable', 'script', 'shortcut', 'macro', 'archive', 'document',
  'model', 'serialized', 'checkpoint', 'other', 'unknown'])
const CHROME_STATES = new Set(['file', 'url', 'content', 'uncommon', 'host', 'unwanted', 'accepted', 'safe', 'warning', 'pending', 'unknown'])
const LEVELS = new Set(['high', 'moderate', 'low', 'unavailable'])
const RESULT_STATES = new Set(['empty', 'partial', 'complete'])
const SIGNALS = new Set(['executable', 'script', 'shortcut', 'macro', 'doubleExtension', 'bidiFilename',
  'mimeMismatch', 'activeMime', 'httpDownload', 'publicIpHost', 'loopbackHost', 'crossSiteRedirect', 'downgrade', 'originChanged',
  'deserialization'])

export function mountDownloads({ request, message }) {
  const home = document.getElementById('home-downloads')
  const status = document.getElementById('download-state')
  const error = document.getElementById('download-error')
  const enable = document.getElementById('download-enable')
  const disable = document.getElementById('download-disable')
  const retry = document.getElementById('download-retry')
  const inspect = document.getElementById('download-inspect')
  const scanStatus = document.getElementById('download-scan-state')
  const modelScope = document.getElementById('download-model-scope')
  const serializedScope = document.getElementById('download-serialized-scope')
  const results = document.getElementById('download-items')
  const excluded = chrome.extension?.inIncognitoContext === true
  let view
  let configuration
  let loading = false
  let change
  let scanning = false
  let statusGeneration = 0
  let scanGeneration = 0
  let renderedState

  const statusVisible = () => view === 'home' || view === 'protection'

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

    if (renderedState !== state) {
      renderedState = state
      home.textContent = status.textContent = message(`downloadStatus_${state}`)
    }
    disable.textContent = message(enabled ? 'downloadDisable' : 'downloadReleaseAccess')
    enable.hidden = excluded || available || permission === 'unknown' || !configuration
    disable.hidden = excluded || (!enabled && permission !== 'granted')
    retry.hidden = state !== 'unknown'
    inspect.hidden = !available
    enable.disabled = disable.disabled = retry.disabled = loading || Boolean(change)
    inspect.disabled = loading || Boolean(change) || scanning || !available
  }

  async function readStatus() {
    if (!statusVisible() || change || loading) return
    if (excluded) return renderStatus()
    loading = true
    renderStatus()
    try {
      // 연속 이벤트로 응답이 폐기되면 보이는 화면에서 한 번만 다시 확인한다.
      for (let attempt = 0; attempt < STATUS_ATTEMPTS && statusVisible() && !change; attempt++) {
        const generation = statusGeneration
        const result = await request('getDownloadStatus').catch(() => undefined)
        if (generation === statusGeneration) {
          configuration = result
          break
        }
      }
    } finally {
      loading = false
      if (statusVisible()) renderStatus()
    }
  }

  function clearScan() {
    // 화면을 벗어나거나 권한이 바뀌면 대기하던 응답도 그리지 않는다.
    scanGeneration++
    scanStatus.textContent = ''
    modelScope.hidden = serializedScope.hidden = true
    if (results.childElementCount) results.replaceChildren()
    results.hidden = true
  }

  function showError(key) {
    error.textContent = key ? message(key) : ''
    error.hidden = !key
  }

  function beginChange(operation) {
    statusGeneration++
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
      // 팝업이 닫혀도 Worker가 설정 변경과 선택 권한 제거를 마친다.
      configuration = await request('setDownloadEnabled', { value: false })
      if (configuration.enabled) throw new Error('Download settings still enabled')
      if (configuration.removalFailed === true) showError('downloadPermissionRemoveFailed')
    } catch {
      showError('downloadDisableFailed')
    } finally {
      change = undefined
      await readStatus()
    }
  })

  function refreshStatus() {
    statusGeneration++
    configuration = undefined
    return readStatus()
  }
  retry.addEventListener('click', refreshStatus)

  function renderScan(response) {
    const state = SCAN_STATES.has(response?.status) ? response.status : 'failed'
    if (!RESULT_STATES.has(state)) {
      scanStatus.textContent = message(`downloadScan_${state}`)
      return
    }
    const items = state !== 'empty' && Array.isArray(response.items)
      ? response.items.slice(0, 10).filter(item => item && typeof item === 'object') : []
    scanStatus.textContent = message(`downloadScan_${state}`, String(items.length))
    let hasModel = false
    let hasSerialized = false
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
      hasModel ||= kind === 'model'
      hasSerialized ||= kind === 'serialized' || kind === 'checkpoint'
      results.append(row)
    }
    if (hasModel && !modelScope.textContent) modelScope.textContent = message('downloadModelScope')
    if (hasSerialized && !serializedScope.textContent) serializedScope.textContent = message('downloadSerializedScope')
    modelScope.hidden = !hasModel
    serializedScope.hidden = !hasSerialized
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
    void refreshStatus()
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
      // 홈에는 확인된 요약만 재사용한다. 검사 제어가 있는 화면 진입 시에는 새로 확인한다.
      if (next === 'protection' || (next === 'home' && !configuration)) void readStatus()
      else if (next === 'home') renderStatus()
    },
    refreshStatus
  }
}
