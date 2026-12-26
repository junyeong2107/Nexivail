const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')

const { extensionRoot, archiveSource } = require('./profile-source.cjs')
const { identity, sampleProcesses } = require('./windows-process-sample.cjs')
let root = path.resolve(process.env.NEX_PHASE31_SRC ?? path.join(extensionRoot, 'src'))
const chrome123 = process.env.NEX_PHASE31_OLD
const executable = process.env.NEX_PHASE35_CHROME ?? chrome123 ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const parent = path.resolve(os.tmpdir())
const prefix = 'nexivail-phase35-profile-'
const trial = process.env.NEX_PHASE35_STATE ?? 'off'
const output = process.env.NEX_PHASE35_OUTPUT
const stopFile = process.env.NEX_PHASE35_STOP_FILE
const report = result => {
  const line = JSON.stringify(result)
  if (output) fs.appendFileSync(output, line + '\n')
  console.log(line)
}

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
  constructor(profile) {
    this.profile = profile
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
    if (trial === 'uninstalled') args.push('--disable-extensions')
    else if (chrome123) args.push('--disable-extensions-except=' + root, '--load-extension=' + root)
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

async function idle(browser, popup, context, seconds, workload) {
  if (popup) await browser.call('Target.closeTarget', { targetId: popup.targetId })
  context.startedAt = new Date().toISOString()
  report({ ...context, event: 'start', elapsed: 0 })
  const start = performance.now()
  const milestones = [3600, 14400, 28800].filter(point => point <= seconds)
  let previousProcesses = new Map()
  let previousElapsed = 0
  let previousWall = Date.now()
  const stopped = () => stopFile && fs.existsSync(stopFile)
  let remaining = seconds * 1000
  do {
    await delay(Math.min(30000, remaining))
    if (stopped()) {
      report({ ...context, event: 'stopped', reason: 'stop-marker',
        sampledAt: new Date().toISOString(), elapsed: performance.now() - start })
      return false
    }
    const work = await workload?.()
    // 브라우저 수준의 프로세스 정보만 조회해 Worker의 자연 종료를 방해하지 않는다.
    const { processInfo: chrome } = await browser.call('SystemInfo.getProcessInfo')
    const { processInfo, memory, missing } = await sampleProcesses(chrome, Date.now())
    const elapsed = performance.now() - start
    const wall = Date.now()
    const intervalSeconds = (wall - previousWall) / 1000
    let intervalCpuSeconds = 0
    for (const item of processInfo) {
      const { cpuTime } = item
      const key = identity(item)
      if (previousProcesses.has(key)) intervalCpuSeconds += Math.max(0, cpuTime - previousProcesses.get(key))
    }
    const renderers = new Set(processInfo.filter(item => item.type === 'renderer').map(item => item.id))
    const sums = { chromePrivateBytes: 0, rendererWorkingSetBytes: 0 }
    for (const process of memory) {
      sums.chromePrivateBytes += process.PrivateMemorySize64
      if (renderers.has(process.Id)) sums.rendererWorkingSetBytes += process.WorkingSet64
    }
    const sample = { ...context, sampledAt: new Date(wall).toISOString(), elapsed,
      worker: Boolean(await browser.worker()), processInfo, memory, missing, work,
      chromePrivateBytes: missing.length ? null : sums.chromePrivateBytes,
      rendererWorkingSetBytes: missing.length ? null : sums.rendererWorkingSetBytes,
      intervalSeconds, intervalCpuSeconds: previousElapsed ? intervalCpuSeconds : null,
      liveCpuSeconds: processInfo.reduce((sum, item) => sum + item.cpuTime, 0) }
    for (const point of milestones) {
      if (previousElapsed < point * 1000 && elapsed >= point * 1000) {
        report({ ...sample, event: 'checkpoint', targetSeconds: point })
      }
    }
    report({ ...sample, event: elapsed >= seconds * 1000 ? 'complete' : 'sample' })
    previousProcesses = new Map(processInfo.map(item => [identity(item), item.cpuTime]))
    previousElapsed = elapsed
    previousWall = wall
    remaining = seconds * 1000 - elapsed
  } while (remaining > 0)
  return true
}

function runInspections(counts) {
  const send = async () => {
    const stats = {}
    for (const [type, count] of Object.entries(counts)) {
      const samples = []
      for (let i = 0; i < count; i++) {
        const start = performance.now()
        const response = await chrome.runtime.sendMessage({ type, includeFiltering: true })
        const status = type === 'inspect' ? response?.data?.result?.status : response?.data?.status
        if (!response?.ok || status !== (type === 'inspect' ? 'ok' : 'complete')) {
          throw Error('Unexpected inspection result: ' + type)
        }
        samples.push(performance.now() - start)
      }
      samples.sort((a, b) => a - b)
      stats[type] = [count, samples.reduce((a, b) => a + b, 0) / count,
        samples[Math.floor(count / 2)], samples[Math.ceil(count * .95) - 1]]
    }
    return stats
  }
  return send()
}

function installProbe() {
  globalThis.perfProbe = {}
  for (const [api, name] of [[chrome.storage.local, 'get'], [chrome.tabs, 'query'],
    [chrome.scripting, 'executeScript']]) {
    const original = api[name].bind(api)
    const stats = { n: 0, time: 0 }
    globalThis.perfProbe[name] = stats
    api[name] = async (...args) => {
      const start = performance.now()
      try {
        return await original(...args)
      } finally {
        stats.n++
        stats.time += performance.now() - start
      }
    }
  }
  return true
}

async function compare(browser, popup, send, context) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.host_permissions, ['http://localhost/*'], 'Use a disposable localhost fixture')
  const server = http.createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' })
    response.end('<form method="post"><input name="sample" type="password"></form>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const target = await browser.tab('http://localhost:' + server.address().port)
    await browser.call('Page.bringToFront', {}, target.sid)
    const exceptions = Array.from({ length: 50 }, (_, i) =>
      'sample' + String(i).padStart(2, '0') + '.example.com').join('\n')
    assert((await send('setFilteringSettings', { adBlockingEnabled: false, trackerBlockingEnabled: false, exceptions })).ok)
    await until(async () => (await send('inspectPrivacy')).data.status === 'complete')
    const run = counts => browser.evaluate(popup.sid, '(' + runInspections + ')(' + JSON.stringify(counts) + ')', 240000)
    await run({ inspect: 200, inspectPrivacy: 100 })
    const bulk = await run({ inspect: 10000, inspectPrivacy: 1000 })
    const worker = await browser.attach((await until(() => browser.worker())).targetId)
    await browser.evaluate(worker, '(' + installProbe + ')()')
    const probe = await run({ inspect: 200, inspectPrivacy: 100 })
    const api = await browser.evaluate(worker, 'perfProbe')
    report({ ...context, bulk, probe, api, workerHeap: await browser.heap(worker),
      popupHeap: await browser.heap(popup.sid), pageHeap: await browser.heap(target.sid) })
  } finally {
    server.close()
  }
}

async function main() {
  const mode = process.argv[2] ?? 'compare'
  if (!['compare', 'idle', 'repeat'].includes(mode)) throw Error('Use compare, idle, or repeat')
  if (!['uninstalled', 'off', 'active', 'download-ready', 'repeated', 'integrated', 'scans'].includes(trial) ||
      (mode !== 'idle' && trial !== 'off')) throw Error('NEX_PHASE35_STATE applies only to idle profiling')
  const seconds = Number(process.argv[3] ?? '33')
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 28800) throw Error('Invalid duration')
  const activity = trial === 'integrated' ? 'on' : process.env.NEX_PHASE35_ACTIVITY ?? 'off'
  assert(['off', 'on'].includes(activity))
  assert(activity === 'off' || ['scans', 'integrated'].includes(trial), 'Activity logging applies to the scan and integrated workloads')
  const requestedCommit = process.env.NEX_PHASE35_COMMIT
  assert(!requestedCommit || !process.env.NEX_PHASE31_SRC, 'Choose a commit or a source path')
  assert(trial !== 'scans' || process.env.NEX_PHASE31_SRC, 'Scans require an isolated source fixture')
  if (output) fs.closeSync(fs.openSync(output, 'wx'))
  const profile = fs.mkdtempSync(path.join(parent, prefix))
  const browser = new Browser(profile)
  let server
  try {
    const commit = requestedCommit && execFileSync('git',
      ['rev-parse', '--verify', '--end-of-options', requestedCommit + '^{commit}'], { encoding: 'utf8' }).trim()
    if (commit && trial !== 'uninstalled') {
      root = archiveSource(commit, profile)
    }
    const manifest = trial !== 'uninstalled' && JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
    const environment = { commit: commit || null, source: manifest ? root : null, versionInManifest: manifest?.version ?? null,
      profile, fixture: trial === 'download-ready' || trial === 'scans',
      mode, activity, seconds, executable, os: os.release(), arch: os.arch(), node: process.version }
    const start = performance.now()
    const version = await browser.launch()
    if (trial === 'uninstalled') {
      await idle(browser, null, { ...environment, browser: version, trial }, seconds)
      return
    }
    const id = chrome123 ? new URL((await until(() => browser.worker())).url).hostname
      : (await browser.call('Extensions.loadUnpacked', { path: root })).id
    const popup = await browser.tab('chrome-extension://' + id + '/popup/index.html')
    await until(() => browser.evaluate(popup.sid, "document.querySelector('#refresh')?.disabled === false"))
    const context = { ...environment, browser: version, trial, ready: performance.now() - start,
      profilerPid: process.pid, browserPid: browser.process.pid,
      zipSha256: process.env.NEX_PHASE35_ZIP_SHA256 ?? null, runId: process.env.NEX_PHASE35_RUN_ID,
      recordVersion: process.env.NEX_PHASE35_RUN_ID ? 1 : undefined }
    const send = (type, value, target = popup, expected) => browser.evaluate(target.sid,
      'chrome.runtime.sendMessage(' + JSON.stringify({ type, value, expected }) + ')', 30000)
    if (mode === 'idle') {
      const verifiesProtection = ['active', 'repeated', 'integrated'].includes(trial)
      const originalLists = { blockedDomains: 'blocked.example.test', exceptionDomains: '' }
      if (verifiesProtection) {
        assert((await send('setDomainLists', originalLists)).ok)
        assert.equal((await send('setProtectionEnabled', true)).data.state, 'active')
        assert((await send('setFilteringSettings', {
          adBlockingEnabled: true, trackerBlockingEnabled: true, exceptions: ''
        })).ok)
        await until(async () => (await send('getDashboardProtection')).data?.filtering.state === 'ready')
      }
      if (trial === 'integrated') assert.equal((await send('setActivityEnabled', true)).data.enabled, true)
      if (trial === 'download-ready' || trial === 'scans') {
        assert(manifest.permissions.includes('downloads'), 'Use a disposable native Downloads fixture')
        const response = await send('setDownloadEnabled', true)
        assert.equal(response.data?.permission, 'granted')
        assert.equal(response.data.enabled, true)
      }
      let page
      if (trial === 'scans') {
        assert.deepEqual(manifest.host_permissions, ['http://localhost/*'], 'Limit host access to the loopback fixture')
        assert.equal((await send('setActivityEnabled', activity === 'on')).data.enabled, activity === 'on')
        server = http.createServer((_, response) => {
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          response.end('<!doctype html><form method="post"><input type="password" name="fixture"></form>')
        }).listen(0, '127.0.0.1')
        await once(server, 'listening')
        page = await browser.tab('http://localhost:' + server.address().port)
      }
      // 반복 시험도 각 표본 사이에 문서를 닫아 상시 열린 팝업의 비용과 구분한다.
      const workload = ['repeated', 'integrated', 'scans'].includes(trial) ? async () => {
        const began = performance.now()
        const target = await browser.tab('chrome-extension://' + id + '/popup/index.html')
        let operations
        try {
          await until(() => browser.evaluate(target.sid, "document.querySelector('#refresh')?.disabled === false"))
          if (trial === 'integrated') {
            const editor = await browser.tab('chrome-extension://' + id + '/options/index.html')
            try {
              await until(() => browser.evaluate(editor.sid, 'Boolean(globalThis.chrome?.runtime?.id)'))
              const expected = (await send('getEditorSettings', undefined, editor)).data.domainLists
              await browser.evaluate(editor.sid, `chrome.storage.local.set({
                domainLists: { blockedDomains: ['latest.example.test'], exceptionDomains: [] }
              })`)
              const conflict = await send('setDomainLists', originalLists, editor, expected)
              assert.equal(conflict.data?.conflict, true)
              const rules = await browser.evaluate(editor.sid, 'chrome.declarativeNetRequest.getDynamicRules()')
              assert.equal(rules.length, 1)
              assert(rules[0].condition.regexFilter.includes('latest'))
            } finally {
              await browser.call('Target.closeTarget', { targetId: editor.targetId })
            }
            assert((await send('setDomainLists', originalLists, target)).ok)
            assert((await send('inspect', undefined, target)).ok)
            assert.equal((await send('getDashboardProtection', undefined, target)).data.filtering.state, 'ready')
            assert((await send('getActivity', undefined, target)).ok)
            operations = { inspect: 1, dashboard: 1, optionsDocuments: 1, listConflict: 1, listSave: 1, activityRead: 1 }
          } else {
            if (page) await browser.call('Page.bringToFront', {}, page.sid)
            for (let i = 0; i < 20; i++) {
              if (page) {
                assert.equal((await send('inspectPrivacy', undefined, target)).data.status, 'complete')
                assert(['complete', 'empty'].includes((await send('inspectDownloads', undefined, target)).data.status))
              } else {
                const status = (await send('getDashboardProtection', undefined, target)).data
                assert.equal(status?.protection.state, 'active')
                assert.equal(status.filtering.state, 'ready')
              }
            }
            operations = page ? { privacy: 20, downloads: 20 } : { dashboard: 20 }
          }
        } finally {
          await browser.call('Target.closeTarget', { targetId: target.targetId })
        }
        return { ...operations, popupDocuments: 1, elapsedMs: performance.now() - began }
      } : undefined
      const complete = await idle(browser, popup, context, seconds, workload)
      if (complete && verifiesProtection) {
        const workerWasIdle = !await browser.worker()
        const target = await browser.tab('chrome-extension://' + id + '/popup/index.html')
        try {
          // 종료·재기동할 수 있는 Worker의 JS 컨텍스트 대신 준비된 확장 문서에서 조회한다.
          await until(() => browser.evaluate(target.sid, `Boolean(globalThis.chrome?.runtime?.id &&
            document.querySelector('#refresh')?.disabled === false)`))
          const { data, ok } = await send('getDashboardProtection', undefined, target)
          assert(ok)
          assert.equal(data.protection.state, 'active')
          assert.equal(data.filtering.state, 'ready')
          const rules = await browser.evaluate(target.sid, `Promise.all([
            chrome.declarativeNetRequest.getEnabledRulesets(),
            chrome.declarativeNetRequest.getDynamicRules()
          ]).then(([enabled, dynamic]) => ({enabled, dynamic}))`)
          assert.deepEqual(rules.enabled.sort(), ['nexivail_ads', 'nexivail_trackers'])
          const { compileProtectionRules } = await import('../src/core/rule-compiler.mjs')
          const [wanted] = compileProtectionRules(['blocked.example.test'])
          assert.equal(rules.dynamic.length, 1)
          const [actual] = rules.dynamic
          assert.equal(actual.id, wanted.id)
          assert.equal(actual.priority, wanted.priority)
          assert.deepEqual(actual.action, wanted.action)
          assert.equal(actual.condition.regexFilter, wanted.condition.regexFilter)
          assert.deepEqual(actual.condition.resourceTypes.toSorted(), wanted.condition.resourceTypes.toSorted())
          assert.equal(actual.condition.requestDomains, undefined)
          assert.equal(Boolean(actual.condition.isUrlFilterCaseSensitive), false)

          const web = await browser.tab('about:blank')
          server = http.createServer((_, response) => response.end('Nexivail loopback verification')).listen(0, '127.0.0.1')
          await once(server, 'listening')
          const url = host => `http://${host}:${server.address().port}/`
          try {
            const allowed = await browser.call('Page.navigate', { url: url('allowed.example.test') }, web.sid)
            assert.equal(allowed.errorText, undefined)
            await until(() => browser.evaluate(web.sid, `document.body?.textContent.includes('Nexivail loopback verification')`))
            const blocked = await browser.call('Page.navigate', { url: url('blocked.example.test') }, web.sid)
            assert.equal(blocked.errorText, 'net::ERR_BLOCKED_BY_CLIENT')
          } finally {
            await browser.call('Target.closeTarget', { targetId: web.targetId })
          }
          report({ ...context, event: 'postflight', sampledAt: new Date().toISOString(),
            workerRestarted: workerWasIdle, rules, loopbackVerified: true })
        } finally {
          await browser.call('Target.closeTarget', { targetId: target.targetId })
        }
      }
    }
    else if (mode === 'compare') await compare(browser, popup, send, context)
    else {
      assert((await send('setProtectionEnabled', true)).ok)
      const worker = await browser.attach((await until(() => browser.worker())).targetId)
      const initialWorkerHeap = await browser.heap(worker)
      const started = performance.now()
      for (let i = 0; i < 1000; i++) {
        const host = 'host' + i + '.example.test'
        const response = await send('setDomainLists', { blockedDomains: host, exceptionDomains: '' })
        assert.equal(response.data?.blockedDomains?.[0], host)
      }
      const elapsed = performance.now() - started
      const rules = await browser.evaluate(worker, 'chrome.declarativeNetRequest.getDynamicRules()')
      assert.equal(rules.length, 1)
      assert(rules[0].condition.regexFilter.includes('host999'))
      report({ ...context, listChanges: 1000, elapsed, initialWorkerHeap,
        finalWorkerHeap: await browser.heap(worker), popupHeap: await browser.heap(popup.sid) })
    }
  } finally {
    server?.close()
    await browser.close()
    // 이번 실행이 생성한 프로필 경로에 한해 정리한다.
    if (path.dirname(path.resolve(profile)) === parent && path.basename(profile).startsWith(prefix)) {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

main().catch(error => {
  if (output && fs.existsSync(output)) {
    report({ event: 'error', sampledAt: new Date().toISOString(), reason: error.message, profilerPid: process.pid })
  }
  console.error(error)
  process.exitCode = 1
})
