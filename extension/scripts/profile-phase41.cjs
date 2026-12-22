const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')

const { extensionRoot, repoRoot } = require('./profile-source.cjs')
const source = path.join(extensionRoot, 'src')
const chrome123 = process.env.NEX_PHASE41_CHROME
const parent = path.resolve(os.tmpdir())
const prefix = 'nexivail-phase41-profile-'

async function until(check, timeout = 12000) {
  const deadline = performance.now() + timeout
  do {
    const result = await check()
    if (result) return result
    await delay(50)
  } while (performance.now() < deadline)
  throw Error('Timed out waiting for Chrome')
}

class Browser {
  constructor(profile, root) {
    this.profile = profile
    this.root = root
    this.requests = new Map()
    this.sequence = 0
  }

  async launch() {
    const args = [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--ignore-certificate-errors',
      '--disable-background-networking', '--no-first-run', '--no-proxy-server',
      '--disable-features=HttpsUpgrades,HttpsFirstModeV2', '--enable-unsafe-extension-debugging',
      '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost',
      '--remote-debugging-port=0', '--user-data-dir=' + this.profile
    ]
    if (chrome123) args.push('--disable-extensions-except=' + this.root, '--load-extension=' + this.root)
    const executable = chrome123 || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    this.process = spawn(executable, [...args, 'about:blank'], { stdio: 'ignore', windowsHide: true })
    const started = once(this.process, 'spawn')
    this.stopped = once(this.process, 'exit')
    // 시작 실패의 종료 이벤트 Promise도 함께 정리한다.
    this.stopped.catch(() => {})
    await started
    const portFile = path.join(this.profile, 'DevToolsActivePort')
    const port = await until(() => fs.existsSync(portFile) &&
      fs.readFileSync(portFile, 'utf8').split('\n')[0].trim().match(/^\d+$/)?.[0])
    const version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json()
    this.socket = new WebSocket(version.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      this.socket.onopen = resolve
      this.socket.onerror = reject
    })
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      const pending = this.requests.get(message.id)
      if (!pending) return
      this.requests.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(Error(message.error.message))
      else pending.resolve(message.result)
    }
    return version.Browser
  }

  call(method, params = {}, sessionId, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const timer = setTimeout(() => {
        this.requests.delete(id)
        reject(Error('Timed out: ' + method))
      }, timeout)
      timer.unref()
      this.requests.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }

  async worker() {
    const { targetInfos } = await this.call('Target.getTargets')
    return targetInfos.find(target => target.type === 'service_worker' &&
      target.url.endsWith('/background/worker.mjs'))
  }

  async attach(targetId) {
    return (await this.call('Target.attachToTarget', { targetId, flatten: true })).sessionId
  }

  async tab(url) {
    const { targetId } = await this.call('Target.createTarget', { url })
    return { targetId, sid: await this.attach(targetId) }
  }

  async evaluate(sessionId, expression, timeout) {
    const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true },
      sessionId, timeout)
    if (result.exceptionDetails) throw Error(result.result.description)
    return result.result.value
  }

  async heap(sid) {
    const before = (await this.call('Runtime.getHeapUsage', {}, sid)).usedSize
    await this.call('HeapProfiler.collectGarbage', {}, sid)
    return [before, (await this.call('Runtime.getHeapUsage', {}, sid)).usedSize]
  }

  async close() {
    if (!this.process?.pid || this.process.exitCode !== null) return
    if (this.socket?.readyState === WebSocket.OPEN) {
      await this.call('Browser.close', {}, undefined, 5000).catch(() => {})
    }
    await Promise.race([this.stopped, delay(8000, undefined, { ref: false })])
    if (this.process.exitCode === null) {
      this.process.kill()
      await this.stopped
    }
    this.socket?.close()
  }
}

const ready = (browser, sid) => until(() => browser.evaluate(sid, "document.querySelector('#refresh')?.disabled === false"))
const send = (browser, sid, type, value) => browser.evaluate(sid,
  'chrome.runtime.sendMessage(' + JSON.stringify({ type, value }) + ')', 30000)
const quote = JSON.stringify
const click = (browser, sid, selector) => browser.evaluate(sid, `document.querySelector(${quote(selector)}).click()`)
const visible = (browser, sid, selector) => browser.evaluate(sid,
  `Boolean(document.querySelector(${quote(selector)})?.getClientRects().length)`)
const enabled = (browser, sid, selector) => browser.evaluate(sid,
  `document.querySelector(${quote(selector)})?.disabled === false`)
const selectView = async (browser, sid, view) => {
  await click(browser, sid, '[data-view-button="' + view + '"]')
  await until(() => visible(browser, sid, '#view-' + view))
}
const openPopup = async (browser, id) => {
  const popup = await browser.tab('chrome-extension://' + id + '/popup/index.html')
  await ready(browser, popup.sid)
  return popup
}
const openOptions = (browser, id) => browser.tab('chrome-extension://' + id + '/options/index.html')
const closeTab = (browser, tab) => browser.call('Target.closeTarget', { targetId: tab.targetId })

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    n: sorted.length,
    mean: values.reduce((total, value) => total + value, 0) / values.length,
    median: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.ceil(sorted.length * .95) - 1]
  }
}

async function fixture() {
  const server = http.createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    response.end('<!doctype html><title>Nexivail loopback</title><form method="post"><input name="test" type="password"></form>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

function installProbe() {
  globalThis.perfProbe = {}
  for (const [api, methods] of [
    [chrome.storage.local, ['get', 'set']],
    [chrome.tabs, ['query', 'get']],
    [chrome.scripting, ['executeScript']],
    [chrome.declarativeNetRequest, ['getDynamicRules', 'getEnabledRulesets', 'updateDynamicRules', 'updateEnabledRulesets']]
  ]) {
    for (const name of methods) {
      if (typeof api[name] !== 'function') continue
      const original = api[name].bind(api)
      const key = api === chrome.storage.local ? 'storage.' + name : api === chrome.tabs ? 'tabs.' + name : name
      const stats = { calls: 0, elapsed: 0 }
      perfProbe[key] = stats
      api[name] = async (...args) => {
        const start = performance.now()
        try {
          return await original(...args)
        } finally {
          stats.calls++
          stats.elapsed += performance.now() - start
        }
      }
    }
  }
  return true
}

async function runMessages(messages, count) {
  const measurements = {}
  for (const [name, message, key, expected] of messages) {
    const samples = []
    const bytes = []
    for (let i = 0; i < count; i++) {
      const start = performance.now()
      const response = await chrome.runtime.sendMessage(message)
      samples.push(performance.now() - start)
      const value = key === 'result' ? response?.data?.result?.status : response?.data?.[key]
      if (!response?.ok || value !== expected) {
        throw Error('Unexpected result for ' + name + ': ' + JSON.stringify(response))
      }
      bytes.push(new TextEncoder().encode(JSON.stringify(response)).length)
    }
    measurements[name] = { samples, bytes }
  }
  return measurements
}

async function runSwitches() {
  const views = Array.from(document.querySelectorAll('[data-view-button]'))
  const samples = []
  for (let i = 0; i < 1000; i++) {
    const button = views[(i + 1) % views.length]
    const started = performance.now()
    button.click()
    const panel = document.getElementById('view-' + button.dataset.viewButton)
    if (!panel?.getClientRects().length) throw Error('View did not switch')
    samples.push(performance.now() - started)
    if (i % 20 === 19) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return samples
}

async function benchmark(browser, id, candidate) {
  const server = await fixture()
  try {
    const loopback = 'http://localhost:' + server.address().port
    const page = await browser.tab(loopback)
    await until(() => browser.evaluate(page.sid, "document.title === 'Nexivail loopback'"))
    const start = performance.now()
    const popup = await openPopup(browser, id)
    const coldReady = performance.now() - start
    await browser.call('Page.bringToFront', {}, page.sid)
    const transport = popup.sid
    const get = (type, value) => send(browser, transport, type, value)
    const domainLists = { blockedDomains: 'blocked.example.test', exceptionDomains: '' }
    const filtering = { adBlockingEnabled: false, trackerBlockingEnabled: false,
      exceptions: Array.from({ length: 50 }, (_, i) => 'example' + i + '.test').join('\n') }
    for (const [type, value] of [['setDomainLists', domainLists], ['setFilteringSettings', filtering]]) {
      assert((await get(type, value)).ok)
    }
    const messages = [
      ['url', { type: 'inspect' }, 'result', 'ok'],
      ['privacy', { type: 'inspectPrivacy' }, 'status', 'complete'],
      ['fullUrl', { type: 'inspect', includeFiltering: true, includeExceptions: true }, 'result', 'ok']
    ]
    const run = (definitions, count) => browser.evaluate(transport,
      '(' + runMessages + ')(' + quote(definitions) + ',' + count + ')', 120000)
    await run(messages, 10)
    const worker = await browser.attach((await until(() => browser.worker())).targetId)
    await browser.evaluate(worker, '(' + installProbe + ')()')
    const sampled = await run(messages, 100)
    const apiBeforeUi = await browser.evaluate(worker, 'perfProbe')
    const measurements = Object.fromEntries(Object.entries(sampled).map(([type, { samples, bytes }]) =>
      [type, { timeMs: summary(samples), responseBytes: summary(bytes) }]))
    if (candidate) {
      const { compactUrl } = await run([['compactUrl', { type: 'inspect', includeDomainLists: false }, 'result', 'ok']], 100)
      measurements.compactUrl = { timeMs: summary(compactUrl.samples), responseBytes: summary(compactUrl.bytes) }
    }
    await browser.evaluate(worker, '(' + installProbeReset + ')()')
    const protectedStates = []
    for (const flag of [true, false]) {
      const protection = await get('setProtectionEnabled', flag)
      assert(protection.ok)
      protectedStates.push(protection.data.state)
      const settings = { ...filtering, adBlockingEnabled: flag, trackerBlockingEnabled: flag }
      assert.equal((await get('setFilteringSettings', settings)).data.state, 'ready')
    }
    assert.deepEqual(protectedStates, ['active', 'disabled'])
    const dnrProbe = await browser.evaluate(worker, 'perfProbe')
    await browser.evaluate(worker, '(' + installProbeReset + ')()')
    const popupDom = await browser.evaluate(transport, "document.querySelectorAll('*').length")
    assert.equal((await get('setActivityEnabled', true)).data.enabled, true)
    await run([messages[1]], 200)
    const activity = await get('getActivity')
    assert.equal(activity.data.count, 200)
    assert.equal(activity.data.entries.length, 20)
    if (candidate) await selectView(browser, transport, 'activity')
    else await browser.evaluate(transport, "document.querySelector('#activity-panel').open = true")
    await until(() => browser.evaluate(transport, "document.querySelector('#activity-list').childElementCount === 20"))
    const activityDom = await browser.evaluate(transport, "document.querySelectorAll('*').length")
    const heapBeforeUi = { popup: await browser.heap(transport), worker: await browser.heap(worker) }
    const ui = {}
    const popupTimes = []
    assert.equal((await get('setActivityEnabled', false)).data.enabled, false)
    for (let i = 0; i < 10; i++) {
      const started = performance.now()
      const repeated = await openPopup(browser, id)
      popupTimes.push(performance.now() - started)
      await closeTab(browser, repeated)
    }
    ui.popupReopenMs = summary(popupTimes)
    if (candidate) {
      await browser.call('Page.bringToFront', {}, popup.sid)
      const switches = await browser.evaluate(transport, '(' + runSwitches + ')()', 60000)
      ui.viewSwitchSyncMs = summary(switches)
      const optionsTimes = []
      for (let i = 0; i < 10; i++) {
        const started = performance.now()
        const options = await openOptions(browser, id)
        await until(() => enabled(browser, options.sid, '#theme'))
        optionsTimes.push(performance.now() - started)
        await closeTab(browser, options)
      }
      ui.optionsReopenMs = summary(optionsTimes)
      const options = await openOptions(browser, id)
      await until(() => enabled(browser, options.sid, '#theme'))
      const themeTimes = []
      for (let i = 0; i < 100; i++) {
        const started = performance.now()
        await changeTheme(browser, options.sid, i % 2 ? 'dark' : 'light')
        themeTimes.push(performance.now() - started)
      }
      ui.themeSaveRoundTripMs = summary(themeTimes)
      ui.optionsDom = await browser.evaluate(options.sid, "document.querySelectorAll('*').length")
      ui.optionsHeap = await browser.heap(options.sid)
      await closeTab(browser, options)
    }
    const heapAfterUi = { popup: await browser.heap(transport), worker: await browser.heap(worker) }
    return { coldReadyMs: coldReady, measurements, apiBeforeUi, dnrProbe, popupDom, activityDom, records: activity.data.count,
      renderedRecords: activity.data.entries.length, ui, heapBeforeUi, heapAfterUi,
      apiTotal: await browser.evaluate(worker, 'perfProbe') }
  } finally {
    server.close()
  }
}

function installProbeReset() {
  for (const stats of Object.values(perfProbe)) {
    stats.calls = 0
    stats.elapsed = 0
  }
  return true
}

async function changeTheme(browser, sid, theme) {
  await browser.evaluate(sid, `{
    const theme = document.querySelector('#theme');
    if (!theme) throw Error('Theme control unavailable');
    theme.value = ${quote(theme)};
    if (!theme.value) throw Error('Theme value unavailable');
    theme.dispatchEvent(new Event('change', { bubbles: true }));
  }`)
  await until(() => browser.evaluate(sid, `!document.querySelector('#theme').disabled &&
    getComputedStyle(document.documentElement).colorScheme === ${quote(theme)}`))
}

async function screenshot(browser, sid, file, width = 386, height = 570) {
  await browser.call('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false
  }, sid)
  await browser.evaluate(sid, 'Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 500))]).then(() => true)')
  const { data } = await browser.call('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false
  }, sid)
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
}

async function main() {
  const mode = process.argv[2] ?? 'bench'
  const count = Number(process.argv[3] ?? (mode === 'bench' ? 3 : 1))
  if (!Number.isSafeInteger(count) || count < 1 || count > 10) throw Error('Invalid run count')
  const work = fs.mkdtempSync(path.join(parent, 'nexivail-phase41-run-'))
  const before = process.env.NEX_PHASE41_BASE ? path.resolve(process.env.NEX_PHASE41_BASE) : path.join(work, 'baseline', 'src')
  const after = process.env.NEX_PHASE41_SRC ? path.resolve(process.env.NEX_PHASE41_SRC) : source
  if (mode === 'bench' && !process.env.NEX_PHASE41_BASE) {
    fs.mkdirSync(path.dirname(before), { recursive: true })
    const archive = path.join(work, 'baseline.tar')
    execFileSync('git', ['archive', '-o', archive, '4f7f2f6', 'src'], { windowsHide: true })
    execFileSync('tar.exe', ['-xf', archive, '-C', path.dirname(before)], { windowsHide: true })
  }
  const revisions = mode === 'bench' ? [['baseline', before], ['candidate', after]]
    .filter(([label]) => !process.env.NEX_PHASE41_ONLY || process.env.NEX_PHASE41_ONLY === label) : [['candidate', after]]
  for (let round = 1; round <= count; round++) {
    for (const [label, root] of revisions) {
      let loaded = root
      if (mode === 'bench' || mode === 'smoke') {
        // 제품 권한을 변경하지 않고 루프백 주입만 허용하는 시험용 사본을 사용한다.
        loaded = path.join(work, label + '-' + round)
        fs.cpSync(root, loaded, { recursive: true })
        const manifestFile = path.join(loaded, 'manifest.json')
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
        manifest.host_permissions = ['http://localhost/*']
        if (mode === 'smoke') manifest.host_permissions.push('http://paypal.com.example.test/*')
        fs.writeFileSync(manifestFile, JSON.stringify(manifest))
      }
      const profile = fs.mkdtempSync(path.join(parent, prefix))
      const browser = new Browser(profile, loaded)
      try {
        const version = await browser.launch()
        const id = chrome123 ? new URL((await until(() => browser.worker())).url).hostname
          : (await browser.call('Extensions.loadUnpacked', { path: loaded })).id
        const result = mode === 'bench' ? await benchmark(browser, id, label === 'candidate')
          : mode === 'smoke' ? await smoke(browser, id)
          : mode === 'normal' ? await normalPermissions(browser, id) : assert.fail('Unknown mode: ' + mode)
        console.log(JSON.stringify({ label, round, version, ...result }))
      } finally {
        await browser.close()
        if (path.dirname(path.resolve(profile)) === parent && path.basename(profile).startsWith(prefix)) {
          fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
        }
      }
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})

async function smoke(browser, id) {
  const server = await fixture()
  const screenshots = path.resolve(process.env.NEX_PHASE41_SCREENSHOTS ?? path.join(repoRoot, 'docs/screenshots/phase-4-1'))
  const captured = []
  const capture = async (sid, name, options = false) => {
    if (process.env.NEX_PHASE41_SKIP_SCREENSHOTS === '1') return
    fs.mkdirSync(screenshots, { recursive: true })
    const filename = name + '.png'
    await screenshot(browser, sid, path.join(screenshots, filename), ...(options ? [1040, 840] : []))
    captured.push(filename)
  }
  try {
    const port = server.address().port
    const page = await browser.tab('http://localhost:' + port)
    await until(() => browser.evaluate(page.sid, "document.title === 'Nexivail loopback'"))
    const popup = await openPopup(browser, id)
    const sid = popup.sid
    const refreshAgainst = async (tab, key, selector) => {
      await browser.call('Page.bringToFront', {}, tab.sid)
      await click(browser, sid, '#refresh')
      await ready(browser, sid)
      if (key) {
        const rendered = await browser.evaluate(sid, `({
          actual: document.querySelector(${quote(selector)}).textContent,
          expected: chrome.i18n.getMessage(${quote(key)}),
          status: document.querySelector('#status').textContent,
          hostname: document.querySelector('#hostname').textContent
        })`)
        assert(rendered.actual.endsWith(rendered.expected), JSON.stringify(rendered))
      }
    }
    await refreshAgainst(page, 'level_none', '#risk-level')
    await capture(sid, '01-home-light')

    await click(browser, sid, '#privacy-shortcut')
    await until(() => visible(browser, sid, '#privacy-inspect'))
    await click(browser, sid, '#privacy-inspect')
    await until(() => visible(browser, sid, '#privacy-findings'))
    assert(await browser.evaluate(sid,
      "document.querySelector('#privacy-state').textContent === chrome.i18n.getMessage('privacy_complete')"))

    await selectView(browser, sid, 'settings')
    await until(() => enabled(browser, sid, '#theme'))
    await changeTheme(browser, sid, 'dark')
    await selectView(browser, sid, 'home')
    await capture(sid, '02-home-dark')
    const options = await openOptions(browser, id)
    await until(() => enabled(browser, options.sid, '#theme'))
    assert.equal(await browser.evaluate(options.sid, "document.querySelector('#theme').value"), 'dark')
    await selectView(browser, sid, 'settings')
    await changeTheme(browser, sid, 'light')

    await selectView(browser, sid, 'protection')
    await capture(sid, '03-protection')

    const enableActivity = await send(browser, sid, 'setActivityEnabled', true)
    assert.equal(enableActivity.data.enabled, true)
    for (const enabled of [true, false]) {
      assert((await send(browser, sid, 'setProtectionEnabled', enabled)).ok)
    }
    await selectView(browser, sid, 'activity')
    await until(() => visible(browser, sid, '#activity-list'))
    await capture(sid, '04-activity')

    await selectView(browser, sid, 'settings')
    await capture(sid, '05-settings')
    await capture(options.sid, '06-options', true)

    const high = await browser.tab('http://paypal.com.example.test:' + port + '/login')
    await until(() => browser.evaluate(high.sid, "document.title === 'Nexivail loopback'"))
    await selectView(browser, sid, 'home')
    await refreshAgainst(high, 'level_high', '#risk-level')
    await capture(sid, '07-high-risk')
    const unavailable = await browser.tab('chrome://version')
    await refreshAgainst(unavailable, 'level_unavailable', '#unavailable-level')
    await until(() => visible(browser, sid, '#unavailable-level'))
    await capture(sid, '08-unavailable')

    const draft = async (option, value) => browser.evaluate(option.sid, `{
      const input = document.querySelector('#blocked-domains');
      input.value = ${quote(value)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`)
    const save = option => click(browser, option.sid, '#domain-lists button[type="submit"]')
    const other = await openOptions(browser, id)
    await until(() => enabled(browser, options.sid, '#domain-fields'))
    await until(() => enabled(browser, other.sid, '#domain-fields'))
    await draft(options, 'kept-draft.example.test')
    await draft(other, 'saved-other.example.test')
    await save(other)
    await until(() => browser.evaluate(other.sid,
      "document.querySelector('#domain-lists-status')?.textContent === chrome.i18n.getMessage('domainListsSaved')"))
    await save(options)
    await until(() => browser.evaluate(options.sid,
      "document.querySelector('#domain-lists-status')?.textContent === chrome.i18n.getMessage('settingsEditConflict')"))
    assert.equal(await browser.evaluate(options.sid, "document.querySelector('#blocked-domains').value"),
      'kept-draft.example.test')
    await browser.evaluate(options.sid, "document.querySelector('#domain-lists-status').scrollIntoView({ block: 'center' })")
    await capture(options.sid, '09-stale-settings-conflict', true)

    await selectView(browser, sid, 'activity')
    await until(() => enabled(browser, sid, '#activity-clear'))
    await click(browser, sid, '#activity-clear')
    await until(() => visible(browser, sid, '#activity-confirm'))
    await capture(sid, '10-delete-confirm')
    await click(browser, sid, '#activity-cancel')
    assert(!(await visible(browser, sid, '#activity-confirm')))
    await click(browser, sid, '#activity-clear')
    await click(browser, sid, '#activity-delete')
    await until(async () => {
      const activity = await send(browser, sid, 'getActivity')
      return activity.ok && activity.data.count === 0
    })
    return { captured, loopbackPrivacyUi: true, optionsConflictPreservedDraft: true, cancelAndDeleteVerified: true }
  } finally {
    server.close()
  }
}

async function normalPermissions(browser, id) {
  const server = await fixture()
  try {
    const tab = await browser.tab('http://localhost:' + server.address().port)
    await until(() => browser.evaluate(tab.sid, "document.title === 'Nexivail loopback'"))
    const popup = await openPopup(browser, id)
    await browser.call('Page.bringToFront', {}, tab.sid)
    await click(browser, popup.sid, '#refresh')
    await ready(browser, popup.sid)
    assert(await visible(browser, popup.sid, '#unavailable-level'))
    assert.equal((await send(browser, popup.sid, 'inspectPrivacy')).data.status, 'unavailable')
    const options = await openOptions(browser, id)
    await until(() => enabled(browser, options.sid, '#domain-fields'))
    return { missingTabGrantDisplayed: true, privacyUnavailable: true, optionsLoaded: true }
  } finally {
    server.close()
  }
}
