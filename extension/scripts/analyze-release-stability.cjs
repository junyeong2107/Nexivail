const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { compileProtectionRules } = require('../src/core/rule-compiler.mjs')
const { identity: windowsIdentity } = require('./windows-process-sample.cjs')

// 프로파일러는 약 30초마다 표본을 수집한다. 2개 주기를 넘는 공백과 5초 이상의 시계 차이는 별도로 표시한다.
const gapLimit = 60_000
const clockTolerance = 5_000
const [expectedRule] = compileProtectionRules(['blocked.example.test'])
const finite = value => Number.isFinite(value) && value >= 0
const bytes = value => Number.isSafeInteger(value) && value >= 0
const pid = value => Number.isSafeInteger(value) && value > 0
const time = value => typeof value === 'string' ? Date.parse(value) : NaN
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const sameMembers = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  expected.every(value => actual.includes(value))

function sameRule(actual) {
  const condition = actual?.condition
  return actual?.id === expectedRule.id && actual.priority === expectedRule.priority &&
    object(actual.action) && Object.keys(actual.action).length === 1 && actual.action.type === 'block' &&
    object(condition) && Object.keys(condition).every(key =>
      ['regexFilter', 'resourceTypes', 'isUrlFilterCaseSensitive'].includes(key)) &&
    condition.regexFilter === expectedRule.condition.regexFilter &&
    sameMembers(condition.resourceTypes, expectedRule.condition.resourceTypes) &&
    (condition.isUrlFilterCaseSensitive === undefined || condition.isUrlFilterCaseSensitive === false)
}

function orderedSamples(samples) {
  if (samples[0]?.event !== 'start') return false
  let lastTime = -Infinity
  let completed = false
  for (const [index, row] of samples.entries()) {
    if (index === 0) continue
    const timestamp = time(row.sampledAt)
    if (!(timestamp >= lastTime)) return false
    lastTime = timestamp
    if (completed) return row.event === 'postflight' && index === samples.length - 1
    if (row.event === 'complete') completed = true
    else if (row.event === 'checkpoint') {
      const following = samples[index + 1]
      if (!['sample', 'complete'].includes(following?.event)) return false
      // 체크포인트는 바로 뒤 표본을 복제한 기록이다. 일부 측정값만 바뀐 경우도 거부한다.
      const { event, targetSeconds, ...checkpointSample } = row
      const { event: followingEvent, ...measurement } = following
      if (!isDeepStrictEqual(checkpointSample, measurement)) return false
    } else if (row.event === 'stopped') return index === samples.length - 1
    else if (row.event !== 'sample') return false
  }
  return true
}

function analyze(samples, status, zipHash) {
  if (!Array.isArray(samples) || !Array.isArray(status) || !samples.every(object) || !status.every(object)) {
    return { evidence: 'failed', reason: 'Malformed session records' }
  }
  const start = samples.find(row => row.event === 'start')
  const launch = status.find(row => row.event === 'launch')
  const end = status.at(-1)
  const rows = samples.filter(row => row.event === 'sample' || row.event === 'complete')
  const points = samples.filter(row => row.event === 'checkpoint')
  const last = rows.at(-1)
  const postflight = samples.find(row => row.event === 'postflight')
  const duration = launch?.seconds ?? 28800
  const trial = launch?.trial ?? 'active'
  const records = [...status, ...samples]
  const versioned = records.some(row => Object.hasOwn(row, 'recordVersion')) ||
    status.some(row => Object.hasOwn(row, 'mode')) || rows.some(row => Object.hasOwn(row, 'missing')) ||
    (postflight && Object.hasOwn(postflight, 'startedAt'))
  const mode = 'idle'
  const checkpoints = [3600, 14400, 28800].filter(point => point <= duration)
  const launchTime = time(launch?.at)
  const integrity = Boolean(start && launch && typeof zipHash === 'string' && /^[a-f0-9]{64}$/.test(zipHash) && status[0] === launch &&
    status.length <= 2 && (status.length === 1 || ['complete', 'stopped', 'error'].includes(end.event)) &&
    pid(launch.runnerPid) && pid(launch.profilerPid) && launch.runnerPid !== launch.profilerPid &&
    status.every(row => row.zipSha256 === zipHash && row.version === launch.version && row.runnerPid === launch.runnerPid &&
      finite(row.elapsedSeconds) && row.elapsedSeconds >= launch.elapsedSeconds && time(row.at) >= launchTime &&
      Math.abs(time(row.at) - launchTime - (row.elapsedSeconds - launch.elapsedSeconds) * 1000) <= clockTolerance) &&
    Number.isSafeInteger(duration) && duration > 0 && duration <= 28800 &&
    (trial === 'active' || trial === 'repeated' || (versioned && trial === 'integrated')) &&
    (!versioned || (typeof launch.runId === 'string' && records.every(row => row.recordVersion === 1) &&
      status.every(row => row.mode === mode && row.profilerPid === launch.profilerPid))) &&
    (launch.runId === undefined || (typeof launch.runId === 'string' && launch.runId.length > 0 &&
      status.every(row => row.runId === launch.runId && row.seconds === duration && row.trial === trial))) &&
    start.trial === trial && start.mode === mode && start.seconds === duration &&
    start.elapsed === 0 && time(start.startedAt) >= launchTime && pid(start.browserPid) &&
    ![launch.profilerPid, launch.runnerPid].includes(start.browserPid) &&
    typeof start.profile === 'string' && start.profile.length > 0 && typeof start.source === 'string' && start.source.length > 0 &&
    typeof launch.version === 'string' && launch.version.length > 0 && orderedSamples(samples) &&
    (end.event !== 'complete' || (time(end.at) >= time(postflight?.sampledAt) &&
      sameMembers(end.checkpoints, checkpoints))) &&
    samples.every(row =>
      row.zipSha256 === zipHash && row.versionInManifest === launch.version && row.profilerPid === launch.profilerPid &&
      row.browserPid === start.browserPid && row.profile === start.profile && row.source === start.source && row.runId === launch.runId &&
      // 실행 ID 도입 이전 기록에는 개별 표본의 일부 필드가 없었다.
      (launch.runId === undefined
        ? [['trial', trial], ['mode', mode], ['seconds', duration]].every(([key, expected]) =>
          !Object.hasOwn(row, key) || row[key] === expected)
        : row.trial === trial && row.mode === mode && row.seconds === duration) &&
      ((row.event === 'postflight' && !versioned && !Object.hasOwn(row, 'startedAt')) || row.startedAt === start.startedAt)))
  let previous = 0
  let previousWall = time(start?.startedAt)
  let maxGap = 0
  let gaps = 0
  let clockIssues = 0
  let incompleteMemory = 0
  let invalidCpu = 0
  let invalidSamples = 0
  let workerSamples = 0
  let workerAppearances = 0
  let worker = false
  let observedCpu = 0
  let previousCpu = new Map()
  const generations = new Map()
  const processes = new Map()
  for (const [index, row] of rows.entries()) {
    const gap = row.elapsed - previous
    if (!finite(row.elapsed) || !(gap > 0) || !(Math.abs(time(row.sampledAt) - time(start?.startedAt) - row.elapsed) <= clockTolerance)) clockIssues++
    if (gap > gapLimit) gaps++
    maxGap = Math.max(maxGap, gap)
    previous = row.elapsed
    const wall = time(row.sampledAt)
    // 생산자는 밀리초 벽시계로 구간을 기록한다. 첫 구간은 시작 표본 기록과 타이머 시작 차이를 허용한다.
    if (typeof row.worker !== 'boolean' || !finite(row.intervalSeconds) || row.intervalSeconds === 0 ||
        !(Math.abs(wall - previousWall - row.intervalSeconds * 1000) <= (index ? 2 : 1000))) invalidSamples++
    previousWall = wall
    if (row.worker === true) {
      workerSamples++
      if (!worker) workerAppearances++
    }
    worker = row.worker
    const processInfo = Array.isArray(row.processInfo) ? row.processInfo.filter(item => object(item) && pid(item.id) &&
      typeof item.type === 'string' && item.type.length > 0 && finite(item.cpuTime)) : []
    const processKey = item => versioned ? windowsIdentity(item) : start?.runId === undefined ? item.id : `${item.type}:${item.id}`
    const intervalCpu = processInfo.reduce((sum, item) => {
      const key = processKey(item)
      return sum + (previousCpu.has(key) ? Math.max(0, item.cpuTime - previousCpu.get(key)) : 0)
    }, 0)
    if ((index ? !finite(row.intervalCpuSeconds) : row.intervalCpuSeconds !== null) || !finite(row.liveCpuSeconds) ||
        (index && Math.abs(intervalCpu - row.intervalCpuSeconds) > 0.001) ||
        !processInfo.length || processInfo.length !== row.processInfo?.length ||
        (versioned && processInfo.some(item => !pid(item.startTimeMs) || item.startTimeMs > wall)) ||
        new Set(processInfo.map(item => item.id)).size !== processInfo.length ||
        !sameMembers(processInfo.filter(item => item.type === 'browser').map(item => item.id), [start?.browserPid]) ||
        Math.abs(processInfo.reduce((sum, item) => sum + item.cpuTime, 0) - row.liveCpuSeconds) > 0.001) invalidCpu++
    if (finite(row.intervalCpuSeconds)) observedCpu += row.intervalCpuSeconds
    const memory = new Map((Array.isArray(row.memory) ? row.memory : []).filter(item => object(item) && pid(item.Id) &&
      bytes(item.PrivateMemorySize64) && bytes(item.WorkingSet64)).map(item => [item.Id, item]))
    if ((versioned && (!Array.isArray(row.missing) || row.missing.length)) ||
        !processInfo.length || memory.size !== row.memory?.length || memory.size !== processInfo.length ||
        processInfo.some(item => !memory.has(item.id)) || !bytes(row.chromePrivateBytes) || !bytes(row.rendererWorkingSetBytes) ||
        [...memory.values()].reduce((sum, item) => sum + item.PrivateMemorySize64, 0) !== row.chromePrivateBytes ||
        processInfo.filter(item => item.type === 'renderer').reduce((sum, item) => sum + (memory.get(item.id)?.WorkingSet64 ?? 0), 0)
          !== row.rendererWorkingSetBytes) incompleteMemory++
    for (const item of processInfo) {
      const identity = `${item.type}:${item.id}`
      // 표본에서 사라졌다 돌아온 PID는 새 프로세스 구간으로 분리한다.
      if (!previousCpu.has(processKey(item))) generations.set(identity, (generations.get(identity) ?? 0) + 1)
      const generation = generations.get(identity) ?? 1
      const key = generation === 1 ? identity : `${identity}#${generation}`
      const values = processes.get(key) ?? { type: item.type, first: row.elapsed, firstCpu: item.cpuTime, observations: 0 }
      if (values.lastCpu > item.cpuTime) invalidCpu++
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
    previousCpu = new Map(processInfo.map(item => [processKey(item), item.cpuTime]))
  }
  const timed = last?.event === 'complete' && last.elapsed >= duration * 1000 &&
    last.elapsed - duration * 1000 <= gapLimit && points.length === checkpoints.length && checkpoints.every((point, index) =>
    points[index].targetSeconds === point && points[index].elapsed >= point * 1000 &&
    points[index].elapsed - point * 1000 <= gapLimit &&
    rows.some(row => row.elapsed === points[index].elapsed && row.sampledAt === points[index].sampledAt))
  const rules = postflight?.rules
  const actual = rules?.dynamic?.[0]
  const functional = Boolean(postflight?.loopbackVerified === true && typeof postflight.workerRestarted === 'boolean' &&
    Array.isArray(rules?.dynamic) && rules.dynamic.length === 1 &&
    sameMembers(rules.enabled, ['nexivail_ads', 'nexivail_trackers']) && sameRule(actual))
  const procedure = end?.event === 'complete' && timed && functional
  const error = [...status, ...samples].find(row => row.event === 'error')
  return {
    trial: start?.trial, elapsedSeconds: (last?.elapsed ?? 0) / 1000, terminal: end?.event ?? 'missing',
    reason: error?.reason ?? end?.reason, integrity, timed, functional, clockIssues, invalidCpu, invalidSamples, samples: rows.length, gaps,
    maxGapSeconds: maxGap / 1000, incompleteMemory, workerSamples, workerAppearances,
    observedCpuSeconds: observedCpu, firstPrivateBytes: rows[0]?.chromePrivateBytes,
    lastPrivateBytes: last?.chromePrivateBytes, processes: Object.fromEntries(processes),
    evidence: error || (launch && start && !integrity) ? 'failed'
      : procedure && integrity && !gaps && !clockIssues && !incompleteMemory && !invalidCpu && !invalidSamples
        ? 'readyForResourceReview' : 'unverified'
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
