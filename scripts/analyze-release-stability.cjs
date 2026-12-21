const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { compileProtectionRules } = require('../src/core/rule-compiler.mjs')

// 프로파일러는 약 30초마다 표본을 수집한다. 2개 주기를 넘는 공백과 5초 이상의 시계 차이는 별도로 표시한다.
const gapLimit = 60_000
const clockTolerance = 5_000
const checkpoints = [3600, 14400, 28800]
const [expectedRule] = compileProtectionRules(['blocked.example.test'])

function analyze(samples, status, zipHash) {
  const start = samples.find(row => row.event === 'start')
  const launch = status.find(row => row.event === 'launch')
  const end = status.at(-1)
  const rows = samples.filter(row => row.event === 'sample' || row.event === 'complete')
  const points = samples.filter(row => row.event === 'checkpoint')
  const last = rows.at(-1)
  const postflight = samples.find(row => row.event === 'postflight')
  const integrity = Boolean(start && launch && zipHash && status.every(row => row.zipSha256 === zipHash) &&
    start.trial === 'active' && start.mode === 'idle' && start.seconds === 28800 &&
    Date.parse(start.startedAt) >= Date.parse(launch.at) &&
    [start, ...rows, ...points, ...(postflight ? [postflight] : [])].every(row =>
      row.zipSha256 === zipHash && row.versionInManifest === launch.version && row.profilerPid === launch.profilerPid))
  let previous = 0
  let maxGap = 0
  let gaps = 0
  let clockIssues = 0
  let incompleteMemory = 0
  let workerSamples = 0
  let workerAppearances = 0
  let worker = false
  let observedCpu = 0
  const processes = new Map()
  for (const row of rows) {
    const gap = row.elapsed - previous
    if (!(gap > 0) || !(Math.abs(Date.parse(row.sampledAt) - Date.parse(start?.startedAt) - row.elapsed) <= clockTolerance)) clockIssues++
    if (gap > gapLimit) gaps++
    maxGap = Math.max(maxGap, gap)
    previous = row.elapsed
    if (row.worker) {
      workerSamples++
      if (!worker) workerAppearances++
    }
    worker = row.worker
    observedCpu += row.intervalCpuSeconds ?? 0
    const memory = new Map((row.memory ?? []).map(item => [item.Id, item]))
    if (!row.processInfo?.length || row.processInfo.some(item => !memory.has(item.id))) incompleteMemory++
    for (const item of row.processInfo ?? []) {
      const key = `${item.type}:${item.id}`
      const values = processes.get(key) ?? { type: item.type, first: row.elapsed, firstCpu: item.cpuTime, observations: 0 }
      values.last = row.elapsed
      values.lastCpu = item.cpuTime
      values.observations++
      const bytes = memory.get(item.id)?.PrivateMemorySize64
      if (bytes !== undefined) {
        values.firstPrivate ??= bytes
        values.lastPrivate = bytes
        values.peakPrivate = Math.max(values.peakPrivate ?? 0, bytes)
      }
      const workingSet = memory.get(item.id)?.WorkingSet64
      if (workingSet !== undefined) {
        values.firstWorkingSet ??= workingSet
        values.lastWorkingSet = workingSet
        values.peakWorkingSet = Math.max(values.peakWorkingSet ?? 0, workingSet)
      }
      processes.set(key, values)
    }
  }
  const timed = last?.event === 'complete' && points.length === checkpoints.length && checkpoints.every((point, index) =>
    points[index].targetSeconds === point && points[index].elapsed >= point * 1000 &&
    points[index].elapsed - point * 1000 <= gapLimit &&
    rows.some(row => row.elapsed === points[index].elapsed && row.sampledAt === points[index].sampledAt))
  const rules = postflight?.rules
  const actual = rules?.dynamic?.[0]
  const functional = Boolean(postflight?.loopbackVerified && rules?.dynamic?.length === 1 &&
    rules.enabled?.length === 2 && rules.enabled.includes('nexivail_ads') && rules.enabled.includes('nexivail_trackers') &&
    actual?.id === expectedRule.id && actual.priority === expectedRule.priority && actual.action?.type === 'block' &&
    actual.condition?.regexFilter === expectedRule.condition.regexFilter)
  const procedure = end?.event === 'complete' && timed && functional
  return {
    trial: start?.trial, elapsedSeconds: (last?.elapsed ?? 0) / 1000, terminal: end?.event ?? 'missing',
    reason: end?.reason, integrity, timed, functional, clockIssues, samples: rows.length, gaps,
    maxGapSeconds: maxGap / 1000, incompleteMemory, workerSamples, workerAppearances,
    observedCpuSeconds: observedCpu, firstPrivateBytes: rows[0]?.chromePrivateBytes,
    lastPrivateBytes: last?.chromePrivateBytes, processes: Object.fromEntries(processes),
    evidence: end?.event === 'error' || (launch && start && !integrity) ? 'failed'
      : procedure && integrity && !gaps && !clockIssues && !incompleteMemory ? 'readyForResourceReview' : 'unverified'
  }
}

if (require.main === module) {
  const run = process.argv[2]
  if (!run) throw Error('Usage: node scripts/analyze-release-stability.cjs <run-directory>')
  const read = file => fs.readFileSync(path.join(run, file), 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  const hash = createHash('sha256').update(fs.readFileSync(path.join(run, 'Nexivail.zip'))).digest('hex')
  const result = analyze(read('samples.jsonl'), read('status.jsonl'), hash)
  console.log(JSON.stringify(result, null, 2))
  if (result.evidence === 'failed') process.exitCode = 1
}

module.exports = { analyze }
