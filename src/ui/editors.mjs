import { MAX_DOMAIN_LIST_LENGTH, MAX_LIST_ENTRIES } from '../core/domain-validator.mjs'
import { FILTER_EXCEPTION_LIMIT } from '../rules/filtering-policy.mjs'

const text = (key, args) => chrome.i18n.getMessage(key, args)

export function mountEditors({ request, root = document, onDomainSaved, onFilteringSaved, onReload }) {
  const select = id => root.getElementById(id)
  const blocked = select('blocked-domains')
  const excepted = select('exception-domains')
  const sites = select('filtering-sites')
  const ad = select('ad-filter')
  const tracker = select('tracker-filter')
  const domainFields = select('domain-fields')
  const filterFields = select('filtering-fields')
  const domainStatus = select('domain-lists-status')
  const filterStatus = select('filtering-error')
  const domainReload = select('domain-reload')
  const filterReload = select('filtering-reload')
  let domain
  let filtering
  let busy = false
  let saving = false

  function updateControls() {
    if (domainFields) domainFields.disabled = busy || saving || !domain
    if (filterFields) filterFields.disabled = busy || saving || !filtering || (!sites && filtering.valid === false)
  }

  function count(input, id, limit) {
    if (!input) return
    input.maxLength = MAX_DOMAIN_LIST_LENGTH / MAX_LIST_ENTRIES * limit
    const output = select(id)
    if (!output) return
    const render = () => {
      const lines = input.value.match(/\S[^\r\n]*/g)?.length ?? 0
      output.textContent = text('settingListCount', [String(lines), String(limit)])
    }
    input.addEventListener('input', render)
    return render
  }

  const countBlocked = count(blocked, 'blocked-count', MAX_LIST_ENTRIES)
  const countExceptions = count(excepted, 'exception-count', MAX_LIST_ENTRIES)
  const countSites = count(sites, 'filtering-count', FILTER_EXCEPTION_LIMIT)
  const readDomain = () => ({ blockedDomains: blocked.value, exceptionDomains: excepted.value })
  const readFiltering = () => ({
    adBlockingEnabled: ad.checked, trackerBlockingEnabled: tracker.checked,
    exceptions: sites?.value ?? filtering?.exceptions.join('\n')
  })

  function renderDomains(lists, replace = false) {
    if (!blocked || !lists?.blockedDomains) return
    const issues = select('domain-list-issues')
    issues.replaceChildren(...(lists.userListIssues ?? []).map(({ list, status }) => {
      const entry = root.createElement('li')
      entry.textContent = text('domainListIssue_' + status, list ? text(list) : undefined)
      return entry
    }))
    issues.hidden = !issues.childElementCount
    // 명시적으로 다시 불러오기 전에는 편집을 시작한 기준과 초안을 보존한다.
    if (!replace && domain && (blocked.value !== domain.blockedDomains.join('\n') ||
        excepted.value !== domain.exceptionDomains.join('\n'))) return
    blocked.value = lists.blockedDomains.join('\n')
    excepted.value = lists.exceptionDomains.join('\n')
    domain = lists
    domainReload.hidden = true
    countBlocked?.()
    countExceptions?.()
    updateControls()
  }

  function renderFiltering(status, replace = false) {
    const next = status?.requested
    if (!ad || !next?.exceptions) return
    const edited = filtering && (ad.checked !== filtering.adBlockingEnabled ||
      tracker.checked !== filtering.trackerBlockingEnabled ||
      (sites && sites.value !== filtering.exceptions.join('\n')))
    if (!replace && edited) return
    filtering = next
    ad.checked = next.adBlockingEnabled
    tracker.checked = next.trackerBlockingEnabled
    if (sites) sites.value = next.exceptions.join('\n')
    filterReload.hidden = true
    countSites?.()
    updateControls()
  }

  async function save(event, isDomain) {
    event.preventDefault()
    const fields = isDomain ? domainFields : filterFields
    if (fields.disabled) return
    const output = isDomain ? domainStatus : filterStatus
    const reload = isDomain ? domainReload : filterReload
    const value = isDomain ? readDomain() : readFiltering()
    const expected = isDomain ? domain : filtering
    saving = true
    updateControls()
    try {
      const result = await request(isDomain ? 'setDomainLists' : 'setFilteringSettings', { value, expected })
      if (result.busy) {
        output.textContent = text('protectionBusy')
        output.hidden = false
        return
      }
      if (result.conflict) {
        output.textContent = text('settingsEditConflict')
        output.hidden = reload.hidden = false
        return
      }
      if (isDomain) {
        renderDomains(result, true)
        output.textContent = text('domainListsSaved')
        await onDomainSaved?.(result)
      } else {
        renderFiltering(result, true)
        output.textContent = ''
        await onFilteringSaved?.(result)
      }
      output.hidden = !output.textContent
    } catch {
      output.textContent = text(isDomain ? 'domainListsError' : 'filteringSaveError')
      output.hidden = false
    } finally {
      saving = false
      updateControls()
    }
  }

  select('domain-lists')?.addEventListener('submit', event => save(event, true))
  select('filtering-form')?.addEventListener('submit', event => save(event, false))
  domainReload?.addEventListener('click', () => onReload?.('domain'))
  filterReload?.addEventListener('click', () => onReload?.('filtering'))
  return { renderDomains, renderFiltering, setBusy(value) { busy = value; updateControls() } }
}
