const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')

const source = path.resolve('src')
const chrome123 = process.env.NEX_PHASE42_CHROME
const parent = path.resolve(os.tmpdir())
const prefix = 'nexivail-phase42-profile-'
const extraTextNames = Array.from({ length: 9 }, (_, index) => 'fixture-' + index + '.txt')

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
      '--headless=new', '--no-sandbox', '--disable-gpu',
      '--disable-background-networking', '--no-first-run', '--no-proxy-server',
      '--enable-unsafe-extension-debugging',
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
      if (message.error) pending.reject(Error(pending.method + ': ' + message.error.message))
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
      this.requests.set(id, { resolve, reject, timer, method })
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

const q = JSON.stringify
const baselineRevision = '56e2544'

function summarize(samples) {
  const sorted = [...samples].sort((left, right) => left - right)
  const percentile = proportion => sorted[Math.ceil(sorted.length * proportion) - 1]
  return { count: sorted.length, median: percentile(.5), p95: percentile(.95) }
}

function minimalPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>'
  ]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return offset
  })
  const xref = body.length
  body += 'xref\n0 4\n0000000000 65535 f \n'
  for (const offset of offsets) body += String(offset).padStart(10, '0') + ' 00000 n \n'
  return body + 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'
}

async function startFixture({ privacy = false } = {}) {
  const pdf = minimalPdf()
  const samples = {
    '/fixture.txt': { name: 'fixture.txt', type: 'text/plain', bytes: 'Nexivail loopback fixture.\n' },
    '/fixture.pdf': { name: 'fixture.pdf', type: 'application/pdf', bytes: pdf }
  }
  for (const name of extraTextNames) {
    samples['/' + name] = { ...samples['/fixture.txt'], name }
  }
  const mismatchedName = extraTextNames.at(-1)
  samples['/' + mismatchedName] = { ...samples['/fixture.pdf'], name: mismatchedName }
  const server = http.createServer((request, response) => {
    const item = samples[request.url]
    if (item) {
      response.writeHead(200, {
        'Content-Type': item.type,
        'Content-Disposition': 'attachment; filename="' + item.name + '"',
        'Cache-Control': 'no-store'
      })
      response.end(item.bytes)
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
      response.end('<!doctype html><title>Nexivail Phase 4.2 loopback</title>' +
        (privacy ? '<form method="post"><input type="password" name="fixture"></form>' : ''))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

async function openPopup(browser, id) {
  const started = performance.now()
  const popup = await browser.tab('chrome-extension://' + id + '/popup/index.html')
  await until(() => browser.evaluate(popup.sid, "document.querySelector('#refresh')?.disabled === false"))
  return { ...popup, coldReadyMs: performance.now() - started }
}

function request(browser, popup, type, value) {
  const message = { type, ...(value === undefined ? {} : { value }) }
  return browser.evaluate(popup.sid, 'chrome.runtime.sendMessage(' + q(message) + ')', 30000)
}

async function collectResponses(message, count) {
  const times = []
  const bytes = []
  let first
  let last
  for (let index = 0; index < count; index++) {
    const started = performance.now()
    last = await chrome.runtime.sendMessage(message)
    times.push(performance.now() - started)
    if (!last?.ok) throw Error('Message failed: ' + message.type)
    if (!index) first = last
    bytes.push(new TextEncoder().encode(JSON.stringify(last)).length)
  }
  return { times, bytes, first, last }
}

async function measuredMessage(browser, popup, message, count) {
  const { times, bytes, first, last } = await browser.evaluate(popup.sid,
    '(' + collectResponses + ')(' + q(message) + ',' + count + ')', 120000)
  return { timeMs: summarize(times), bytes: summarize(bytes), first, last }
}

async function nativeDownloads(browser, origin, names = ['fixture.txt', 'fixture.pdf']) {
  const directory = path.join(browser.profile, 'nexivail-fixtures')
  fs.mkdirSync(directory, { recursive: true })
  // 브라우저가 직접 다운로드하고 이 격리 프로필 아래에만 저장한다.
  await browser.call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true })
  const tab = await browser.tab(origin)
  try {
    await until(() => browser.evaluate(tab.sid, "document.title === 'Nexivail Phase 4.2 loopback'"))
    for (const name of names) {
      await browser.call('Page.navigate', { url: origin + '/' + name }, tab.sid)
      await until(() => fs.existsSync(path.join(directory, name)))
    }
    return fs.readdirSync(directory).map(name => ({ name, bytes: fs.statSync(path.join(directory, name)).size }))
  } finally {
    await browser.call('Target.closeTarget', { targetId: tab.targetId })
  }
}

function installProbe() {
  globalThis.phase42Probe = { counts: {}, fixture: null }
  const wrap = (api, key, label) => {
    const real = api[key].bind(api)
    phase42Probe.counts[label] = 0
    api[key] = (...args) => {
      phase42Probe.counts[label]++
      return real(...args)
    }
  }
  wrap(chrome.storage.local, 'get', 'storage.get')
  wrap(chrome.storage.local, 'set', 'storage.set')
  wrap(chrome.tabs, 'query', 'tabs.query')
  wrap(chrome.permissions, 'contains', 'permissions.contains')
  if (chrome.downloads) wrap(chrome.downloads, 'search', 'downloads.search')
  return true
}

function mockDownloadBoundary(origin) {
  const probe = phase42Probe
  const contains = chrome.permissions.contains.bind(chrome.permissions)
  const remove = chrome.permissions.remove.bind(chrome.permissions)
  const supplied = [
    { id: 1, filename: 'C:/nexivail-fixture-private/fixture.txt', mime: 'text/plain', danger: 'safe',
      state: 'complete', incognito: false, url: origin + '/fixture.txt?unused-private-sentinel=1', finalUrl: origin + '/fixture.txt',
      referrer: origin + '/unused-private-sentinel', startTime: new Date().toISOString(), totalBytes: 26 },
    { id: 2, filename: 'C:/nexivail-fixture-private/fixture.pdf', mime: 'application/pdf', danger: 'safe',
      state: 'complete', incognito: false, url: origin + '/fixture.pdf?unused-private-sentinel=2', finalUrl: origin + '/fixture.pdf',
      referrer: origin + '/unused-private-sentinel', startTime: new Date().toISOString(), totalBytes: 298 }
  ]
  probe.fixture = { granted: true, query: null }
  probe.counts['downloads.search'] = 0
  probe.counts['permissions.remove'] = 0
  chrome.permissions.contains = request => {
    if (request?.permissions?.length === 1 && request.permissions[0] === 'downloads') {
      probe.counts['permissions.contains']++
      return Promise.resolve(probe.fixture.granted)
    }
    return contains(request)
  }
  chrome.permissions.remove = request => {
    if (request?.permissions?.length === 1 && request.permissions[0] === 'downloads') {
      probe.counts['permissions.remove']++
      probe.fixture.granted = false
      return Promise.resolve(true)
    }
    return remove(request)
  }
  if (chrome.downloads) throw Error('Unexpected native Downloads API access')
  Object.defineProperty(chrome, 'downloads', { configurable: true, value: {
    async search(query) {
      probe.counts['downloads.search']++
      probe.fixture.query = query
      return supplied
    }
  } })
  return true
}

function resetProbe() {
  for (const key of Object.keys(phase42Probe.counts)) phase42Probe.counts[key] = 0
  return true
}

async function cpuSnapshot(browser) {
  const { processInfo } = await browser.call('SystemInfo.getProcessInfo')
  return processInfo
}

function cpuDelta(before, after) {
  const start = new Map(before.map(item => [item.id, item.cpuTime]))
  return after.reduce((total, item) => total + (start.has(item.id) ? Math.max(0, item.cpuTime - start.get(item.id)) : 0), 0)
}

async function testUrl(browser, popup, page) {
  await browser.call('Page.bringToFront', {}, page.sid)
  const message = { type: 'inspect', includeDomainLists: false, includeFiltering: true }
  await measuredMessage(browser, popup, message, 10)
  const url = await measuredMessage(browser, popup, message, 100)
  assert.deepEqual(url.first, url.last)
  assert.equal(url.last.data.result.status, 'ok')
  assert.equal(url.last.data.result.hostname, 'localhost')
  return { timeMs: url.timeMs, bytes: url.bytes, response: url.last }
}

async function waitForWorkerExit(browser, worker, popup) {
  await browser.call('Target.detachFromTarget', { sessionId: worker })
  await browser.call('Target.closeTarget', { targetId: popup.targetId })
  const started = performance.now()
  const initial = await cpuSnapshot(browser)
  try {
    await until(async () => !(await browser.worker()), 45000)
  } catch {
    return { exited: false, elapsedMs: performance.now() - started }
  }
  return { exited: true, elapsedMs: performance.now() - started,
    processCpuSeconds: cpuDelta(initial, await cpuSnapshot(browser)) }
}

function assertRedacted(result, expectedCount = 2) {
  assert(['complete', 'partial'].includes(result.status), q(result))
  assert.equal(result.items.length, expectedCount)
  assert.doesNotMatch(q(result), /localhost|fixture(?:-\d+)?\.(?:txt|pdf)|nexivail-fixture-private|unused-private-sentinel/)
}

function instrumentScanClick() {
  const real = chrome.runtime.sendMessage.bind(chrome.runtime)
  globalThis.phase42UiScan = null
  chrome.runtime.sendMessage = async (...args) => {
    const start = performance.now()
    const result = await real(...args)
    if (args[0]?.type === 'inspectDownloads') {
      phase42UiScan = { data: result, durationMs: performance.now() - start,
        bytes: new TextEncoder().encode(JSON.stringify(result)).length }
    }
    return result
  }
  return true
}

const scanButton = '#download-inspect'
const enableButton = '#download-enable'
const disableButton = '#download-disable'
const click = (browser, popup, selector) => browser.evaluate(popup.sid, `document.querySelector(${q(selector)}).click()`)
const visible = (browser, popup, selector) => browser.evaluate(popup.sid,
  `Boolean(document.querySelector(${q(selector)})?.getClientRects().length)`)
const isActionable = (browser, popup, selector) => browser.evaluate(popup.sid,
  `Boolean(document.querySelector(${q(selector)})?.getClientRects().length &&
    !document.querySelector(${q(selector)}).disabled)`)

async function scanUi(browser, popup, expectedCount = 2) {
  await browser.evaluate(popup.sid, '(' + instrumentScanClick + ')()')
  await click(browser, popup, '[data-view-button="protection"]')
  await until(() => isActionable(browser, popup, scanButton))
  await click(browser, popup, scanButton)
  const sample = await until(() => browser.evaluate(popup.sid, 'phase42UiScan'))
  assert(sample.data.ok)
  assertRedacted(sample.data.data, expectedCount)
  await until(() => browser.evaluate(popup.sid,
    "document.querySelector('#download-items').childElementCount === " + expectedCount))
  const preview = await browser.evaluate(popup.sid, "document.querySelector('#download-items').textContent")
  assert.doesNotMatch(preview, /localhost|fixture\.(?:txt|pdf)|nexivail-fixture-private|unused-private-sentinel/)
  return { timeMs: sample.durationMs, bytes: sample.bytes, data: sample.data.data, rendered: expectedCount }
}

async function boundsScenario(browser, id, origin) {
  const popup = await openPopup(browser, id)
  const worker = await browser.attach((await until(() => browser.worker())).targetId)
  assert.equal((await request(browser, popup, 'setDownloadEnabled', true)).data.enabled, true)
  await nativeDownloads(browser, origin, ['fixture.txt'])
  const one = await scanUi(browser, popup, 1)
  const files = await nativeDownloads(browser, origin, ['fixture.pdf', ...extraTextNames])
  assert.equal(files.length, 11)
  const ten = await scanUi(browser, popup, 10)
  assert(ten.data.items.some(item => item.signals.includes('mimeMismatch')))

  // 실제 조회 시작 뒤 응답만 보류해 팝업이 닫히는 순서를 재현한다.
  await browser.evaluate(worker, `globalThis.nativeSearch = chrome.downloads.search.bind(chrome.downloads);
    chrome.downloads.search = async query => {
      const result = await nativeSearch(query);
      await new Promise(resolve => { globalThis.releaseDownloadSearch = resolve });
      chrome.downloads.search = nativeSearch;
      return result;
    }; true`)
  await click(browser, popup, scanButton)
  await until(() => browser.evaluate(worker, "typeof releaseDownloadSearch === 'function'"))
  await browser.call('Target.closeTarget', { targetId: popup.targetId })
  await browser.evaluate(worker, 'releaseDownloadSearch(); true')

  const reopened = await openPopup(browser, id)
  await click(browser, reopened, '[data-view-button="protection"]')
  await until(() => isActionable(browser, reopened, scanButton))
  assert.equal(await browser.evaluate(reopened.sid, "document.querySelector('#download-items').childElementCount"), 0)
  assert.equal((await scanUi(browser, reopened, 10)).rendered, 10)
  return { browserHistory: files.length, one, ten, closedDuringSearch: true, reopenedWithoutResults: true }
}

async function runtimeScenario(browser, id, label, round, origin, runIdle) {
  const page = await browser.tab(origin)
  await until(() => browser.evaluate(page.sid, "document.title === 'Nexivail Phase 4.2 loopback'"))
  const totalCpuBefore = await cpuSnapshot(browser)
  const popup = await openPopup(browser, id)
  const worker = await browser.attach((await until(() => browser.worker())).targetId)
  await browser.evaluate(worker, '(' + installProbe + ')()')
  const counts = () => browser.evaluate(worker, 'phase42Probe.counts')
  const reset = () => browser.evaluate(worker, '(' + resetProbe + ')()')
  const heap = async () => ({ worker: await browser.heap(worker), popup: await browser.heap(popup.sid) })
  const url = await testUrl(browser, popup, page)
  const result = { coldReadyMs: popup.coldReadyMs, url, commonCalls: await counts(),
    commonCpuSeconds: cpuDelta(totalCpuBefore, await cpuSnapshot(browser)), initialHeap: await heap() }
  if (label === 'baseline') return result

  await reset()
  const disabled = await request(browser, popup, 'getDownloadStatus')
  assert.deepEqual(disabled, { ok: true, data: { enabled: false, permission: 'granted' } })
  assert.equal((await request(browser, popup, 'inspectDownloads')).data.status, 'disabled')
  result.B = { state: disabled.data, counts: await counts(), heap: await heap() }
  assert.equal(result.B.counts['downloads.search'], 0)

  const files = await nativeDownloads(browser, origin)
  assert.equal(files.length, 2)
  assert(files.every(item => item.bytes > 0))
  await reset()
  const enabled = await request(browser, popup, 'setDownloadEnabled', true)
  assert.deepEqual(enabled, { ok: true, data: { enabled: true, permission: 'granted' } })
  result.C = { state: enabled.data, nativeFiles: files, counts: await counts(), heap: await heap() }
  assert.equal(result.C.counts['downloads.search'], 0)

  await reset()
  const single = await scanUi(browser, popup)
  result.D = { ...single, counts: await counts(), heap: await heap() }
  assert.equal(result.D.counts['downloads.search'], 1)

  for (const count of [10, 100, 1000]) {
    await reset()
    const initial = await cpuSnapshot(browser)
    const run = await measuredMessage(browser, popup, { type: 'inspectDownloads' }, count)
    assertRedacted(run.first.data)
    assert.deepEqual(run.last, run.first)
    const phase = { timeMs: run.timeMs, bytes: run.bytes, counts: await counts(),
      processCpuSeconds: cpuDelta(initial, await cpuSnapshot(browser)), heap: await heap() }
    assert.equal(phase.counts['downloads.search'], count)
    result['scans' + count] = phase
  }

  await reset()
  const after = await request(browser, popup, 'setDownloadEnabled', false)
  assert.equal(after.ok, true)
  assert.equal(after.data.enabled, false)
  assert.equal(after.data.permission, 'granted')
  assert.equal((await request(browser, popup, 'inspectDownloads')).data.status, 'disabled')
  await until(() => browser.evaluate(popup.sid, "document.querySelector('#download-items').childElementCount === 0"))
  result.G = { status: after.data, counts: await counts(), heap: await heap() }
  assert.equal(result.G.counts['downloads.search'], 0)
  result.processCpuSeconds = cpuDelta(totalCpuBefore, await cpuSnapshot(browser))

  if (runIdle && round === 1) result.H = await waitForWorkerExit(browser, worker, popup)
  return result
}

async function packagedScenario(browser, id, origin, mock, { closeBeforeRelease = false } = {}) {
  let popup = await openPopup(browser, id)
  assert.deepEqual(await request(browser, popup, 'getDownloadStatus'),
    { ok: true, data: { enabled: false, permission: 'missing' } })
  assert.deepEqual(await request(browser, popup, 'setDownloadEnabled', true),
    { ok: true, data: { enabled: false, permission: 'missing' } })
  assert.equal((await request(browser, popup, 'inspectDownloads')).data.status, 'disabled')
  await click(browser, popup, '[data-view-button="protection"]')
  await until(() => isActionable(browser, popup, enableButton))
  assert(!(await visible(browser, popup, scanButton)))
  const worker = await browser.attach((await until(() => browser.worker())).targetId)
  assert.equal(await browser.evaluate(worker, 'typeof chrome.downloads'), 'undefined')
  const observed = { packagedPermission: 'missing', enabled: false, searchUnavailable: true, coldReadyMs: popup.coldReadyMs }
  if (!mock) return observed

  await browser.evaluate(worker, '(' + installProbe + ')()')
  await browser.evaluate(worker, '(' + mockDownloadBoundary + ')(' + q(origin) + ')')
  await browser.evaluate(popup.sid, `chrome.permissions.request = async () => false; true`)
  await click(browser, popup, enableButton)
  await until(() => visible(browser, popup, '#download-error'))
  assert(!(await visible(browser, popup, scanButton)))
  assert.equal((await request(browser, popup, 'getDownloadStatus')).data.enabled, false)

  await browser.evaluate(popup.sid, `chrome.permissions.request = async () => true; true`)
  await until(() => isActionable(browser, popup, enableButton))
  await click(browser, popup, enableButton)
  await until(() => isActionable(browser, popup, scanButton))
  const ui = await scanUi(browser, popup)
  const probe = await browser.evaluate(worker, 'phase42Probe')
  assert.equal(probe.counts['downloads.search'], 1)
  assert.equal(probe.fixture.query.limit, 10)
  assert.deepEqual(probe.fixture.query.orderBy, ['-startTime'])

  await browser.evaluate(popup.sid, `chrome.permissions.remove = async request => {
    return request?.permissions?.[0] === 'downloads'
  }; true`)
  if (closeBeforeRelease) {
    await browser.evaluate(worker, `
      const removeMock = chrome.permissions.remove.bind(chrome.permissions);
      chrome.permissions.remove = async request => {
        await new Promise(resolve => { globalThis.releasePhase42Removal = resolve });
        return removeMock(request);
      };
      true
    `)
  }
  await until(() => isActionable(browser, popup, disableButton))
  await click(browser, popup, disableButton)
  if (closeBeforeRelease) {
    await until(() => browser.evaluate(worker, "typeof releasePhase42Removal === 'function'"))
    assert.equal(await browser.evaluate(worker,
      "chrome.storage.local.get('downloadEnabled').then(data => data.downloadEnabled)"), false)
    await browser.call('Target.closeTarget', { targetId: popup.targetId })
    await browser.evaluate(worker, 'releasePhase42Removal()')
    popup = await openPopup(browser, id)
    await click(browser, popup, '[data-view-button="protection"]')
    await until(() => isActionable(browser, popup, enableButton))
    assert.equal(await browser.evaluate(worker, "phase42Probe.counts['permissions.remove']"), 1)
  }
  await until(() => browser.evaluate(popup.sid, "document.querySelector('#download-items').childElementCount === 0"))
  const disabled = await until(async () => {
    const state = (await request(browser, popup, 'getDownloadStatus')).data
    return !state.enabled && state
  })
  if (disabled.permission === 'granted') {
    await browser.evaluate(worker, 'chrome.permissions.remove({ permissions: [\'downloads\'] })')
  }
  const released = await request(browser, popup, 'getDownloadStatus')
  assert.deepEqual(released, { ok: true, data: { enabled: false, permission: 'missing' } })
  assert(!(await visible(browser, popup, scanButton)))

  return { ...observed, mock: { declined: true, granted: true, ui, searchQuery: probe.fixture.query,
    disableClearedResults: true, permissionRelease: released.data.permission, closedBeforeRelease: closeBeforeRelease } }
}

function safeRemove(directory, basenamePrefix) {
  if (path.dirname(path.resolve(directory)) === parent && path.basename(directory).startsWith(basenamePrefix)) {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}

function benchmarkSource(sourcePath, work, label, round) {
  const root = path.join(work, label + '-' + round)
  fs.cpSync(sourcePath, root, { recursive: true })
  const manifestPath = path.join(root, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  // URL 비교 전용 권한과 후보의 실제 다운로드 API 시험은 제품과 별도인 임시 사본에만 적용한다.
  manifest.host_permissions = ['http://localhost/*']
  if (label === 'candidate') {
    assert.deepEqual(manifest.optional_permissions, ['downloads'])
    delete manifest.optional_permissions
    manifest.permissions.push('downloads')
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))
  return root
}

async function main() {
  const mode = process.argv[2] ?? 'bench'
  const count = Number(process.argv[3] ?? (mode === 'bench' ? 3 : 1))
  assert(['bench', 'normal', 'mock', 'bounds'].includes(mode), 'Use bench, normal, mock, or bounds')
  assert(Number.isSafeInteger(count) && count >= 1 && count <= 10, 'Invalid run count')
  const tmpPrefix = 'nexivail-phase42-run-'
  const work = fs.mkdtempSync(path.join(parent, tmpPrefix))
  const server = await startFixture()
  try {
    const origin = 'http://localhost:' + server.address().port
    const candidate = path.resolve(process.env.NEX_PHASE42_SRC ?? source)
    const baseline = path.join(work, 'baseline', 'src')
    if (mode === 'bench') {
      fs.mkdirSync(path.dirname(baseline), { recursive: true })
      const archive = path.join(work, 'baseline.tar')
      execFileSync('git', ['archive', '-o', archive, baselineRevision, 'src'], { windowsHide: true })
      execFileSync('tar.exe', ['-xf', archive, '-C', path.dirname(baseline)], { windowsHide: true })
    }
    const targets = (mode === 'bench' ? [['baseline', baseline], ['candidate', candidate]] : [['candidate', candidate]])
      .filter(([label]) => !process.env.NEX_PHASE42_ONLY || process.env.NEX_PHASE42_ONLY === label)
    let previousUrl
    for (let round = 1; round <= count; round++) {
      for (const [label, sourcePath] of targets) {
        const root = mode === 'bench' || mode === 'bounds' ? benchmarkSource(sourcePath, work, label, round) : sourcePath
        const profile = fs.mkdtempSync(path.join(parent, prefix))
        const browser = new Browser(profile, root)
        try {
          const version = await browser.launch()
          const id = chrome123 ? new URL((await until(() => browser.worker())).url).hostname
            : (await browser.call('Extensions.loadUnpacked', { path: root })).id
          const result = mode === 'bench'
            ? await runtimeScenario(browser, id, label, round, origin, process.env.NEX_PHASE42_IDLE === '1')
            : mode === 'bounds' ? await boundsScenario(browser, id, origin)
              : await packagedScenario(browser, id, origin, mode === 'mock')
          if (mode === 'bench') {
            if (label === 'baseline') previousUrl = result.url.response
            else if (previousUrl) assert.deepEqual(result.url.response, previousUrl)
            result.url.identicalToBaseline = label === 'candidate' && previousUrl !== undefined
            delete result.url.response
          }
          console.log(q({ mode, label, round, version, ...result }))
        } finally {
          await browser.close()
          safeRemove(profile, prefix)
        }
      }
    }
  } finally {
    server.close()
    safeRemove(work, tmpPrefix)
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}

module.exports = {
  Browser, assertRedacted, click, cpuDelta, cpuSnapshot, extraTextNames, installProbe, isActionable,
  measuredMessage, nativeDownloads, openPopup, packagedScenario, request, resetProbe, safeRemove, scanUi,
  startFixture, summarize, until, waitForWorkerExit
}
