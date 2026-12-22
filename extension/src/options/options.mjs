import { mountEditors } from '../ui/editors.mjs'
import { mountTheme } from '../ui/theme.mjs'

const message = key => chrome.i18n.getMessage(key)
const select = id => document.getElementById(id)
const feedback = select('options-feedback')
const loadStatus = select('options-load-status')
const retry = select('options-retry')
const filteringState = select('filtering-state')

document.documentElement.lang = message('@@ui_locale').replaceAll('_', '-')
document.title = message('optionsTitle')
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = message(element.dataset.i18n)
}

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload })
  if (!response?.ok) throw new Error('Nexivail request failed')
  return response.data
}

function renderFilteringState(status) {
  filteringState.textContent = message(`filtering_${status.state}`)
  filteringState.hidden = false
}

const editors = mountEditors({ request, onFilteringSaved: renderFilteringState, onReload: loadEditors })
let loading = false

async function loadEditors(kind) {
  if (loading) return
  loading = true
  editors.setBusy(true)
  if (!kind) {
    feedback.hidden = false
    retry.hidden = true
    loadStatus.textContent = message('optionsLoading')
  }
  const output = kind === 'domain' ? select('domain-lists-status')
    : kind === 'filtering' ? select('filtering-error') : loadStatus
  try {
    const { domainLists, filtering } = await request('getEditorSettings')
    // 다시 불러오기를 선택한 양식에만 저장된 값으로 초안을 바꾼다.
    if (kind !== 'filtering') editors.renderDomains(domainLists, kind === 'domain')
    if (kind !== 'domain') {
      editors.renderFiltering(filtering, kind === 'filtering')
      renderFilteringState(filtering)
    }
    output.textContent = ''
    feedback.hidden = true
    if (kind) output.hidden = true
  } catch {
    output.textContent = message('optionsLoadError')
    output.hidden = false
    if (!kind) retry.hidden = false
  } finally {
    editors.setBusy(false)
    loading = false
  }
}

retry.addEventListener('click', () => void loadEditors())
void mountTheme()
void loadEditors()
