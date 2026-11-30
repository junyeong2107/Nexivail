const message = key => chrome.i18n.getMessage(key)
const ui = {
  hostname: document.querySelector('#hostname'),
  connection: document.querySelector('#connection'),
  status: document.querySelector('#status'),
  signals: document.querySelector('#signals'),
  refresh: document.querySelector('#refresh'),
  hostSignals: document.querySelector('#host-signals'),
  settingsError: document.querySelector('#settings-error')
}

document.documentElement.lang = message('@@ui_locale').replaceAll('_', '-')
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = message(element.dataset.i18n)
}

const unavailableMessages = {
  unavailable: 'unavailable',
  unsupported: 'unsupported',
  invalid: 'invalid'
}
const signalMessages = {
  ipHost: 'signalIpHost',
  punycodeHost: 'signalPunycodeHost',
  userInfo: 'signalUserInfo'
}
let savedHostSignals

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload })
  if (!response?.ok) throw new Error('Nexivail request failed')
  return response.data
}

function setBusy(busy) {
  ui.refresh.disabled = busy
  ui.hostSignals.disabled = busy || savedHostSignals === undefined
}

function clearResult(status) {
  ui.hostname.hidden = true
  ui.hostname.textContent = ''
  ui.connection.hidden = true
  ui.connection.textContent = ''
  ui.signals.hidden = true
  ui.signals.replaceChildren()
  ui.status.textContent = message(status)
}

function renderResult(result) {
  if (result.status !== 'ok') {
    clearResult(unavailableMessages[result.status] ?? 'inspectionError')
    return
  }

  // 탭에서 가져온 호스트는 HTML이 아닌 텍스트로만 표시한다.
  ui.hostname.textContent = result.hostname
  ui.hostname.hidden = false
  ui.connection.textContent = message(result.scheme === 'https' ? 'connectionHttps' : 'connectionHttp')
  ui.connection.classList.toggle('warning', result.scheme === 'http')
  ui.connection.hidden = false

  const entries = result.signals.filter(code => Object.hasOwn(signalMessages, code))
  for (const code of entries) {
    const item = document.createElement('li')
    item.textContent = message(signalMessages[code])
    ui.signals.append(item)
  }
  ui.signals.hidden = entries.length === 0
  ui.status.textContent = message(entries.length > 0 ? 'hasSignals' : 'noSignals')
}

async function inspect() {
  clearResult('loading')
  try {
    const { result, showHostSignals } = await request('inspect')
    savedHostSignals = showHostSignals
    ui.hostSignals.checked = showHostSignals
    renderResult(result)
  } catch {
    clearResult('inspectionError')
  }
}

async function refresh() {
  setBusy(true)
  ui.settingsError.hidden = true
  await inspect()
  setBusy(false)
}

ui.refresh.addEventListener('click', refresh)
ui.hostSignals.addEventListener('change', async () => {
  setBusy(true)
  ui.settingsError.hidden = true
  const value = ui.hostSignals.checked
  try {
    await request('setHostSignals', { value })
    savedHostSignals = value
    await inspect()
  } catch {
    ui.hostSignals.checked = savedHostSignals
    ui.settingsError.textContent = message('settingsError')
    ui.settingsError.hidden = false
  } finally {
    setBusy(false)
  }
})

void refresh()
