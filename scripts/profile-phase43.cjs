const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

if (process.env.NEX_PHASE43_CHROME) process.env.NEX_PHASE42_CHROME = process.env.NEX_PHASE43_CHROME
const {
  Browser, assertRedacted, click, cpuDelta, cpuSnapshot, extraTextNames, installProbe, isActionable,
  measuredMessage, nativeDownloads, openPopup, packagedScenario, request, resetProbe, safeRemove, scanUi,
  startFixture, summarize, until, waitForWorkerExit
} = require('./profile-phase42.cjs')

const tmp = path.resolve(os.tmpdir())
const prefix = 'nexivail-phase43-'
const historical = ['4f7f2f6', '56e2544', '716487d']
const current = 'candidate'
const downloadBaseline = '716487d'
const snapshotHost = 'google.com.account-verify-security.long-customer-support-name.example.test'
const q = JSON.stringify
const closeTab = (browser, tab) => browser.call('Target.closeTarget', { targetId: tab.targetId })
const hasDownloads = label => label !== historical[0] && label !== historical[1]
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim()
const revision = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')

function archive(work, label) {
  const target = path.join(work, label)
  fs.mkdirSync(target, { recursive: true })
  const bundle = path.join(target, 'source.tar')
  execFileSync('git', ['archive', '-o', bundle, label, 'src'], { windowsHide: true })
  execFileSync('tar.exe', ['-xf', bundle, '-C', target], { windowsHide: true })
  return path.join(target, 'src')
}

function copyFixture(work, source, label, round, screenshot) {
  const target = path.join(work, label + '-fixture-' + round)
  fs.cpSync(source, target, { recursive: true })
  const manifestFile = path.join(target, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  manifest.host_permissions = ['http://localhost/*']
  if (screenshot) manifest.host_permissions.push('http://' + snapshotHost + '/*')
  // 네이티브 API 시험용 파일에만 필수 권한을 선언한다. 정식 선택 권한은 mock 모드에서 검증한다.
  if (hasDownloads(label)) {
    assert(manifest.optional_permissions?.includes('downloads'))
    manifest.optional_permissions = manifest.optional_permissions.filter(value => value !== 'downloads')
    manifest.permissions.push('downloads')
  }
  fs.writeFileSync(manifestFile, q(manifest))
  if (process.env.NEX_PHASE43_STAGES === '1') instrumentPrivacy(target)
  return target
}

// 런타임 파일은 건드리지 않고 격리 복사본에서만 계측한다.
function instrumentPrivacy(root) {
  const change = (file, edit) => {
    const full = path.join(root, file)
    fs.writeFileSync(full, edit(fs.readFileSync(full, 'utf8').replaceAll('\r\n', '\n')))
  }
  const replace = (source, from, to) => {
    assert(source.includes(from), 'Unknown privacy profiling source shape: ' + from)
    return source.replace(from, to)
  }
  const timer = `
    const recordStage = (name, start) => {
      const stages = globalThis.nexPrivacyStages ??= {}
      ;(stages[name] ??= []).push(performance.now() - start)
    }
    const timeStage = async (name, read) => {
      const start = performance.now()
      try { return await read() } finally { recordStage(name, start) }
    }
  `
  change('content/privacy-inspector.mjs', source => {
    source = replace(source, "  const html =", "  const walkStart = performance.now()\n  const html =")
    source = replace(source, "  const routes = new Map()", "  const routeStart = performance.now()\n  const routes = new Map()")
    return replace(source, "return { forms:", "return { timing: [routeStart - walkStart, performance.now() - routeStart], forms:")
  })
  change('background/privacy-inspection.mjs', source => {
    source = replace(source, "initial = await activeTab(tabs)", "initial = await timeStage('initialTab', () => activeTab(tabs))")
    source = replace(source, "await scripting.executeScript({ ...injection, func: collectPrivacy })",
      "await timeStage('collectIPC', () => scripting.executeScript({ ...injection, func: collectPrivacy }))")
    source = replace(source, "      if (!scanned) return", `
      if (scanned?.result?.timing) {
        const [walk, routes] = scanned.result.timing
        delete scanned.result.timing
        const stages = globalThis.nexPrivacyStages ??= {}
        ;(stages.walkAndControls ??= []).push(walk)
        ;(stages.formRoutes ??= []).push(routes)
      }
      if (!scanned) return`)
    let tab = 0
    source = source.replaceAll('await activeTab(tabs)', () =>
      "await timeStage('" + (tab++ === 0 ? 'confirmedTab' : 'finalTab') + "', () => activeTab(tabs))")
    source = replace(source, 'await scripting.executeScript({ ...injection, func: () => true })',
      "await timeStage('documentCheck', () => scripting.executeScript({ ...injection, func: () => true }))")
    source = replace(source, '      const result = analyzePrivacy', '      const analyzeStart = performance.now()\n      const result = analyzePrivacy')
    source = replace(source, '      if (beforeDelivery) {', "      recordStage('analyze', analyzeStart)\n      if (beforeDelivery) {")
    source = replace(source, 'await beforeDelivery(() => changed ? { status:', "await timeStage('recordDelivery', () => beforeDelivery(() => changed ? { status:")
    source = replace(source, "'changed' } : result)\n", "'changed' } : result))\n")
    return timer + source
  })
  change('background/activity-manager.mjs', source => timer +
    replace(replace(source, 'await store.begin()', "await timeStage('activityRead', () => store.begin())"),
      'await store.append(generation, events)', "await timeStage('activityWrite', () => store.append(generation, events))"))
}

async function inBrowser(extension, run) {
  const profile = fs.mkdtempSync(path.join(tmp, prefix + 'profile-'))
  const browser = new Browser(profile, extension)
  try {
    const version = await browser.launch()
    const id = process.env.NEX_PHASE42_CHROME ? new URL((await until(() => browser.worker())).url).hostname
      : (await browser.call('Extensions.loadUnpacked', { path: extension })).id
    return { version, ...await run(browser, id) }
  } finally {
    await browser.close()
    safeRemove(profile, prefix + 'profile-')
  }
}

async function capture(browser, popup, name) {
  const folder = path.resolve(process.env.NEX_PHASE43_SCREENSHOTS ?? 'docs/screenshots/phase-4-3')
  fs.mkdirSync(folder, { recursive: true })
  await browser.call('Page.bringToFront', {}, popup.sid)
  await browser.call('Emulation.setDeviceMetricsOverride', {
    width: 386, height: 570, deviceScaleFactor: 1, mobile: false
  }, popup.sid)
  await browser.evaluate(popup.sid, 'document.fonts.ready.then(() => true)')
  const { data } = await browser.call('Page.captureScreenshot', { format: 'png', fromSurface: true }, popup.sid)
  fs.writeFileSync(path.join(folder, name), Buffer.from(data, 'base64'))
  return name
}

async function capturePair(browser, id, origin, label) {
  const tag = label === current ? 'after' : 'before'
  await nativeDownloads(browser, origin, ['fixture.pdf', 'fixture.txt'])
  const url = new URL(origin)
  url.hostname = snapshotHost
  url.pathname = '/login'
  const sample = await browser.tab(url.href)
  const popup = await openPopup(browser, id)
  await browser.call('Page.bringToFront', {}, sample.sid)
  await click(browser, popup, '#refresh')
  await until(() => browser.evaluate(popup.sid,
    `document.querySelector('#hostname')?.textContent === ${q(snapshotHost)}`))
  const home = await capture(browser, popup, tag + '-home-long-host.png')
  const worker = await browser.attach((await until(() => browser.worker())).targetId)
  // 실제 TXT는 그대로 두고 화면 비교에서만 미분류 형식의 실행 가능 MIME을 흉내 낸다.
  await browser.evaluate(worker, `
    const searchFixture = chrome.downloads.search.bind(chrome.downloads);
    chrome.downloads.search = async filter => (await searchFixture(filter)).map(item =>
      item.filename.endsWith('.txt') ? {
        ...item, filename: item.filename.slice(0, -4) + '.opaque', mime: 'application/x-msdownload'
      } : item);
    true
  `)
  assert.equal((await request(browser, popup, 'setDownloadEnabled', true)).data.enabled, true)
  const download = await scanUi(browser, popup)
  assert.equal(download.data.items.some(item => item.signals.includes('activeMime')), label === current)
  await browser.evaluate(popup.sid,
    "document.querySelector('#download-scan-state').scrollIntoView({ block: 'center' }); true")
  const protection = await capture(browser, popup, tag + '-protection-download.png')
  return { files: [home, protection], downloads: download.rendered, syntheticActiveMime: true }
}

async function main() {
  const mode = process.argv[2] ?? 'bench'
  const runs = Number(process.argv[3] ?? 3)
  assert(['bench', 'privacy', 'before', 'after', 'mock'].includes(mode))
  assert(Number.isSafeInteger(runs) && runs >= 1 && runs <= 10)
  const base = process.env.NEX_PHASE43_BASE
  const comparison = process.env.NEX_PHASE43_COMPARE
  const sourceOverride = process.env.NEX_PHASE43_SRC
  assert(!comparison || (base && !sourceOverride), 'COMPARE requires BASE and cannot be combined with SRC')
  assert(!base || (['bench', 'privacy'].includes(mode) && !process.env.NEX_PHASE43_ONLY), 'BASE selects a complete benchmark pair')
  const activity = process.env.NEX_PHASE43_ACTIVITY ?? 'off'
  assert(['off', 'on', 'both'].includes(activity))
  const output = process.env.NEX_PHASE43_OUTPUT
  if (output) fs.closeSync(fs.openSync(output, 'wx'))
  const report = value => {
    const line = q(value)
    if (output) fs.appendFileSync(output, line + '\n')
    console.log(line)
  }
  const head = revision('HEAD')
  const work = fs.mkdtempSync(path.join(tmp, prefix + 'run-'))
  const fixture = await startFixture({ privacy: true })
  try {
    const origin = 'http://localhost:' + fixture.address().port
    const candidate = path.resolve(sourceOverride ?? 'src')
    if (mode === 'mock') {
      report(await inBrowser(candidate, (browser, id) =>
        packagedScenario(browser, id, origin, true, { closeBeforeRelease: true })))
      return
    }
    if (mode === 'before' || mode === 'after') {
      const label = mode === 'before' ? downloadBaseline : current
      const source = label === current ? candidate : archive(work, label)
      const extension = copyFixture(work, source, label, 1, true)
      report(await inBrowser(extension, (browser, id) => capturePair(browser, id, origin, label)))
      return
    }
    const targets = base
      ? [['base', revision(base)], [current, comparison ? revision(comparison) : null]]
      : [...historical, current].filter(label => !process.env.NEX_PHASE43_ONLY || process.env.NEX_PHASE43_ONLY === label)
        .map(label => [label, label === current ? null : revision(label)])
    assert(targets.length, 'No matching benchmark target')
    for (const target of targets) {
      const [label, commit] = target
      target.push(commit ? archive(work, commit) : candidate)
    }
    for (let round = 1; round <= runs; round++) {
      let expectedUrl
      let expectedPrivacy
      for (const [label, commit, source] of targets) {
        const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
        const extension = copyFixture(work, source, label, round, false)
        const measured = await inBrowser(extension, (browser, id) =>
          benchmark(browser, id, origin, label, round, activity, mode))
        const { outcomes, ...summary } = measured
        expectedUrl ??= outcomes.url
        expectedPrivacy ??= outcomes.privacy
        assert.deepEqual(outcomes.url, expectedUrl)
        assert.deepEqual(outcomes.privacy, expectedPrivacy)
        report({ label, round, runs, commit: commit ?? (sourceOverride ? null : head),
          source: commit ? 'commit archive' : source,
          workingTree: !commit && !sourceOverride,
          versionInManifest: manifest.version, activityMode: activity, mode, stages: process.env.NEX_PHASE43_STAGES === '1',
          os: os.release(), arch: os.arch(), node: process.version,
          ...summary, sameUrl: true, samePrivacy: true })
      }
    }
  } finally {
    fixture.close()
    safeRemove(work, prefix + 'run-')
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})

function installExtraProbe() {
  const measures = phase42Probe.counts
  const pairs = [
    [chrome.scripting, ['executeScript']],
    [chrome.declarativeNetRequest, ['getDynamicRules', 'getEnabledRulesets', 'updateDynamicRules', 'updateEnabledRulesets']]
  ]
  for (const [api, methods] of pairs) {
    for (const method of methods) {
      const original = api[method].bind(api)
      measures[method] = 0
      api[method] = (...args) => {
        measures[method]++
        return original(...args)
      }
    }
  }
  return true
}

async function cycleViews() {
  const buttons = Array.from(document.querySelectorAll('[data-view-button]'))
  const durations = []
  for (let index = 0; index < 1000; index++) {
    const button = buttons[(index + 1) % buttons.length]
    const started = performance.now()
    button.click()
    if (!document.getElementById(button.getAttribute('aria-controls'))?.getClientRects().length) {
      throw Error('Unexpected view state')
    }
    durations.push(performance.now() - started)
    if (index % 20 === 19) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return durations
}

async function cyclePreferences() {
  const durations = []
  for (let index = 0; index < 100; index++) {
    const started = performance.now()
    const confirmed = await chrome.runtime.sendMessage({ type: 'setHostSignals', value: index % 2 === 1 })
    if (!confirmed?.ok) throw Error('Preference write failed')
    durations.push(performance.now() - started)
  }
  return durations
}

const hostEntries = (prefix, count, suffix = 'example.test') =>
  Array.from({ length: count }, (_, index) => prefix + index + '.' + suffix).join('\n')
const asMeasure = ({ timeMs, bytes }) => ({ timeMs, bytes })

async function benchmark(browser, id, origin, label, round, activityMode, mode) {
  const page = await browser.tab(origin)
  await until(() => browser.evaluate(page.sid, "document.title === 'Nexivail Phase 4.2 loopback'"))
  const popup = await openPopup(browser, id)
  const worker = await browser.attach((await until(() => browser.worker())).targetId)
  await browser.evaluate(worker, '(' + installProbe + ')()')
  await browser.evaluate(worker, '(' + installExtraProbe + ')()')
  const reset = () => browser.evaluate(worker, '(' + resetProbe + ')()')
  const counts = () => browser.evaluate(worker, 'phase42Probe.counts')
  const heap = async () => ({ worker: await browser.heap(worker), popup: await browser.heap(popup.sid) })
  const ask = (type, value) => request(browser, popup, type, value)
  const compare = async (message, count) => {
    await reset()
    const timed = message.type === 'inspectPrivacy' && process.env.NEX_PHASE43_STAGES === '1'
    if (timed) await browser.evaluate(worker, 'globalThis.nexPrivacyStages = {}')
    const start = await cpuSnapshot(browser)
    const data = await measuredMessage(browser, popup, message, count)
    const processCpuSeconds = cpuDelta(start, await cpuSnapshot(browser))
    const stages = timed ? Object.fromEntries(Object.entries(await browser.evaluate(worker, 'globalThis.nexPrivacyStages'))
      .map(([name, times]) => [name, summarize(times)])) : undefined
    return { metric: { ...asMeasure(data), counts: await counts(), processCpuSeconds, stages }, last: data.last.data }
  }
  const overallStart = await cpuSnapshot(browser)
  const summary = { coldReadyMs: popup.coldReadyMs, startupHeap: await heap() }
  await reset()

  const blockedDomains = hostEntries('block', 200)
  const exceptionDomains = hostEntries('except', 200)
  const exceptions = hostEntries('site', 50, 'example.com')
  const started = performance.now()
  const domain = await ask('setDomainLists', { blockedDomains, exceptionDomains })
  assert.equal(domain.data.blockedDomains.length, 200)
  assert.equal(domain.data.exceptionDomains.length, 200)
  const filter = await ask('setFilteringSettings', { adBlockingEnabled: false, trackerBlockingEnabled: false, exceptions })
  assert.equal(filter.data.requested.exceptions.length, 50)
  summary.limits = { blocked: 200, exceptions: 200, sites: 50, elapsedMs: performance.now() - started, counts: await counts() }

  await browser.call('Page.bringToFront', {}, page.sid)
  const urlMessage = { type: 'inspect', includeDomainLists: false, includeFiltering: true }
  const privacyMessage = { type: 'inspectPrivacy' }
  await measuredMessage(browser, popup, urlMessage, 10)
  await measuredMessage(browser, popup, privacyMessage, 10)
  const url = await compare(urlMessage, 100)
  if (activityMode === 'on') assert.equal((await ask('setActivityEnabled', true)).data.enabled, true)
  const privacy = await compare(privacyMessage, 100)
  assert.equal(url.last?.result?.hostname, 'localhost')
  assert.equal(url.last.result.status, 'ok')
  assert.equal(privacy.last?.status, 'complete')
  summary.url = url.metric
  summary.privacy = privacy.metric
  if (activityMode === 'both') {
    assert.equal((await ask('setActivityEnabled', true)).data.enabled, true)
    summary.privacyRecorded = (await compare(privacyMessage, 100)).metric
    assert.equal((await ask('setActivityEnabled', false)).data.enabled, false)
  }
  if (process.env.NEX_PHASE43_PRIVACY_SHAPES === '1') {
    summary.privacyShapes = {}
    for (const [name, fixture] of Object.entries({
      elements: "for (let i=0;i<10100;i++) root.append(document.createElement('span'))",
      formsAndControls: "for (let i=0;i<101;i++) { const f=document.createElement('form'); for(let j=0;j<11;j++){ const field=document.createElement('input'); field.name='fixture'; field.type='email'; f.append(field); } root.append(f); }",
      textAndComments: "for (let i=0;i<20000;i++) root.append(document.createTextNode('test'),document.createComment('test'))"
    })) {
      await browser.evaluate(page.sid, "(() => { const root=document.createElement('div'); root.id='perf-fixture'; " +
        fixture + "; document.body.append(root); return true })()")
      const shape = await compare(privacyMessage, 20)
      assert.equal(shape.last.status, name === 'textAndComments' ? 'complete' : 'partial')
      summary.privacyShapes[name] = { ...shape.metric, result: shape.last }
      await browser.evaluate(page.sid, "document.getElementById('perf-fixture').remove(); true")
    }
  }
  summary.commonHeap = await heap()
  summary.commonProcessCpuSeconds = cpuDelta(overallStart, await cpuSnapshot(browser))
  const outcomes = { url: { result: url.last.result, risk: url.last.risk }, privacy: privacy.last }
  if (mode === 'privacy') return { ...summary, outcomes }

  await reset()
  const preferenceTimes = await browser.evaluate(popup.sid, '(' + cyclePreferences + ')()', 60000)
  const edits = []
  for (let index = 0; index < 10; index++) {
    const begin = performance.now()
    const updated = await ask('setDomainLists', {
      blockedDomains: hostEntries(index % 2 ? 'block' : 'alternate', 200), exceptionDomains
    })
    assert.equal(updated.data.blockedDomains.length, 200)
    edits.push(performance.now() - begin)
  }
  summary.settings = { hostSignalsMs: summarize(preferenceTimes), maxDomainListMs: summarize(edits), counts: await counts() }

  assert.equal((await ask('setActivityEnabled', true)).data.enabled, true)
  await measuredMessage(browser, popup, privacyMessage, 200)
  const activity = await compare({ type: 'getActivity' }, 1000)
  assert.equal(activity.last.count, 200)
  assert.equal(activity.last.entries.length, 20)
  const hasViews = label !== historical[0]
  if (hasViews) {
    await click(browser, popup, '[data-view-button="activity"]')
  } else {
    await browser.evaluate(popup.sid, "document.querySelector('#activity-panel').open = true")
  }
  await until(() => browser.evaluate(popup.sid, "document.querySelector('#activity-list').childElementCount === 20"))
  const popupNodes = () => browser.evaluate(popup.sid, "document.querySelectorAll('*').length")
  summary.activity = { ...activity.metric, stored: activity.last.count, rendered: 20, popupNodes: await popupNodes(), heap: await heap() }

  if (hasViews) {
    await reset()
    await browser.call('Page.bringToFront', {}, popup.sid)
    const begin = await cpuSnapshot(browser)
    const durations = await browser.evaluate(popup.sid, '(' + cycleViews + ')()', 60000)
    await until(() => browser.evaluate(popup.sid, "document.querySelector('#refresh')?.disabled === false"))
    summary.views = { timeMs: summarize(durations), counts: await counts(),
      processCpuSeconds: cpuDelta(begin, await cpuSnapshot(browser)), heap: await heap(), popupNodes: await popupNodes() }
  }

  await reset()
  const popupReopen = []
  const optionsReopen = []
  let optionsNodes
  for (let index = 0; index < 10; index++) {
    const repeated = await openPopup(browser, id)
    popupReopen.push(repeated.coldReadyMs)
    await closeTab(browser, repeated)
    if (hasViews) {
      const begin = performance.now()
      const options = await browser.tab('chrome-extension://' + id + '/options/index.html')
      await until(() => browser.evaluate(options.sid, "document.querySelector('#domain-fields')?.disabled === false"))
      optionsReopen.push(performance.now() - begin)
      optionsNodes = await browser.evaluate(options.sid, "document.querySelectorAll('*').length")
      await closeTab(browser, options)
    }
  }
  summary.reopens = { popupMs: summarize(popupReopen),
    ...(hasViews ? { optionsMs: summarize(optionsReopen), optionsNodes } : {}), counts: await counts() }

  if (hasDownloads(label)) {
    assert.equal((await ask('setActivityEnabled', false)).data.enabled, false)
    const disabled = await compare({ type: 'getDownloadStatus' }, 10)
    assert.equal(disabled.last.enabled, false)
    assert.equal(disabled.metric.counts['downloads.search'], 0)
    await nativeDownloads(browser, origin, ['fixture.txt'])
    assert.equal((await ask('setDownloadEnabled', true)).data.enabled, true)
    const one = await compare({ type: 'inspectDownloads' }, 100)
    assertRedacted(one.last, 1)
    assert.equal(one.metric.counts['downloads.search'], 100)
    await nativeDownloads(browser, origin, ['fixture.pdf', ...extraTextNames.slice(0, 8)])
    const ten = await compare({ type: 'inspectDownloads' }, 100)
    assertRedacted(ten.last, 10)
    assert.equal(ten.metric.counts['downloads.search'], 100)
    const repeat = await compare({ type: 'inspectDownloads' }, 1000)
    assertRedacted(repeat.last, 10)
    assert.equal(repeat.metric.counts['downloads.search'], 1000)
    await reset()
    const disable = (await ask('setDownloadEnabled', false)).data
    assert.equal(disable.enabled, false)
    assert.equal(disable.permission, 'granted')
    assert.equal((await ask('inspectDownloads')).data.status, 'disabled')
    summary.download = { off: disabled.metric, one: one.metric, ten: ten.metric, repeat: repeat.metric,
      disabled: disable, disabledCalls: await counts(), heap: await heap() }
    assert.equal(summary.download.disabledCalls['downloads.search'], 0)
  }

  if (round === 1 && process.env.NEX_PHASE43_IDLE === '1' && hasDownloads(label)) {
    summary.idle = await waitForWorkerExit(browser, worker, popup)
  }
  return { ...summary, outcomes }
}
