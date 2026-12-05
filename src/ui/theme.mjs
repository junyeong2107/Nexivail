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
  const report = () => {
    if (status) status.textContent = chrome.i18n.getMessage('settingsError')
  }
  // 테마는 확장 페이지에서만 읽고 적용하므로 Worker를 깨우지 않는다.
  try {
    saved = normalizeTheme((await chrome.storage.local.get(THEME_KEY))[THEME_KEY])
  } catch {
    report()
  }
  apply(saved)
  if (!select) return
  select.disabled = false
  select.addEventListener('change', async () => {
    const next = normalizeTheme(select.value)
    select.disabled = true
    try {
      await chrome.storage.local.set({ [THEME_KEY]: next })
      saved = next
      if (status) status.textContent = ''
    } catch {
      report()
    } finally {
      apply(saved)
      select.disabled = false
    }
  })
}
