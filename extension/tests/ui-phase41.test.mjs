import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mountTheme, THEME_KEY } from '../src/ui/theme.mjs'

test('themes recover a malformed preference, persist locally, and roll back a failed save', async t => {
  const original = globalThis.chrome
  t.after(() => { globalThis.chrome = original })
  let value = 'invalid'
  let fails = false
  let change
  const select = { disabled: true, addEventListener(type, handler) { assert.equal(type, 'change'); change = handler } }
  const status = {}
  const root = { documentElement: { dataset: {} }, querySelector: id => id === '#theme' ? select : status }
  globalThis.chrome = {
    i18n: { getMessage: key => key },
    storage: { onChanged: { addListener() {} }, local: {
      async get(key) { assert.equal(key, THEME_KEY); return { [key]: value } },
      async set(data) {
        if (fails) throw Error('Synthetic Storage failure')
        assert.deepEqual(Object.keys(data), [THEME_KEY])
        value = data[THEME_KEY]
      }
    } }
  }
  await mountTheme(root)
  assert.equal(select.value, 'system')
  select.value = 'dark'
  await change()
  assert.equal(value, 'dark')
  assert.equal(root.documentElement.dataset.theme, 'dark')
  fails = true
  select.value = 'light'
  await change()
  assert.equal(select.value, 'dark')
  assert.equal(status.textContent, 'settingsError')
  assert.equal(select.disabled, false)
})

test('an open theme view follows storage changes even before its initial read returns', async t => {
  const original = globalThis.chrome
  t.after(() => { globalThis.chrome = original })
  let storedThemeChanged
  let finishReading
  const select = { addEventListener() {} }
  const root = { documentElement: { dataset: {} }, querySelector: id => id === '#theme' ? select : {} }
  globalThis.chrome = { storage: {
    onChanged: { addListener(listener) { storedThemeChanged = listener } },
    local: { get: () => new Promise(resolve => { finishReading = resolve }) }
  } }
  const mounting = mountTheme(root)
  storedThemeChanged?.({ [THEME_KEY]: { newValue: 'dark' } }, 'local')
  finishReading({ [THEME_KEY]: 'light' })
  await mounting
  assert.equal(select.value, 'dark')
  assert.equal(root.documentElement.dataset.theme, 'dark')
  storedThemeChanged({ [THEME_KEY]: {} }, 'local')
  assert.equal(select.value, 'system')
})

test('popup sections and packaged options and icon resources have localized labels and valid dimensions', async () => {
  const read = path => readFile(new URL('../src/' + path, import.meta.url))
  const manifest = JSON.parse(await read('manifest.json'))
  const popup = (await read(manifest.action.default_popup)).toString()
  const options = (await read(manifest.options_ui.page)).toString()
  const en = JSON.parse(await read('_locales/en/messages.json'))
  const ko = JSON.parse(await read('_locales/ko/messages.json'))
  for (const view of ['home', 'protection', 'activity', 'settings']) {
    assert.match(popup, new RegExp(`data-view-button="${view}" aria-controls="view-${view}"`))
    assert.match(popup, new RegExp(`id="view-${view}"`))
  }
  for (const [, key] of (popup + options).matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)) {
    assert.ok(en[key]?.message && ko[key]?.message, key)
  }
  for (const size of [16, 32, 48, 128]) {
    const png = await read(manifest.icons[size])
    assert.equal(png.toString('ascii', 12, 16), 'IHDR')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size])
  }
})
