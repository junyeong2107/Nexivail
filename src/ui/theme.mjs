export const THEME_KEY = 'displayTheme'
export const normalizeTheme = value => ['light', 'dark'].includes(value) ? value : 'system'

export async function mountTheme(root = document) {
  const select = root.querySelector('#theme')
  const status = root.querySelector('#theme-status')
  const apply = theme => {
    root.documentElement.dataset.theme = theme
    if (select) select.value = theme
  }
  let saved = 'system'
  let revision = 0
  const report = () => {
    if (status) status.textContent = chrome.i18n.getMessage('settingsError')
  }
  // 테마는 확장 페이지에서만 읽고 적용하므로 Worker를 깨우지 않는다.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.hasOwn(changes, THEME_KEY)) return
    revision++
    saved = normalizeTheme(changes[THEME_KEY].newValue)
    apply(saved)
  })
  try {
    const stored = await chrome.storage.local.get(THEME_KEY)
    if (revision === 0) saved = normalizeTheme(stored[THEME_KEY])
  } catch {
    if (revision === 0) report()
  }
  apply(saved)
  if (!select) return
  select.disabled = false
  select.addEventListener('change', async () => {
    const next = normalizeTheme(select.value)
    const started = revision
    select.disabled = true
    try {
      await chrome.storage.local.set({ [THEME_KEY]: next })
      if (started === revision) saved = next
      if (status) status.textContent = ''
    } catch {
      report()
    } finally {
      apply(saved)
      select.disabled = false
    }
  })
}
