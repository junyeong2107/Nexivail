import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze } from '../scripts/analyze-release-stability.cjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'
import { argumentsFor, validateEntries } from '../scripts/run-release-stability.cjs'

test('stability runner requires an explicit ZIP hash, safe entry set and bounded workload', () => {
  const hash = 'a'.repeat(64)
  assert.equal(argumentsFor(['test.zip', hash, '14400', 'idle']).seconds, 14400)
  assert.equal(argumentsFor(['test.zip', hash, '28800', 'repeated']).trial, 'repeated')
  for (const args of [[], ['test.zip', 'broken', '3600', 'idle'], ['test.zip', hash, '28801', 'idle'],
    ['test.zip', hash, '3600', 'scans'], ['test.zip', hash, '3600', 'idle', '--unknown']]) assert.throws(() => argumentsFor(args))
  assert.equal(validateEntries(['manifest.json', 'popup/index.html'], ['manifest.json', 'popup/index.html']), true)
  for (const name of ['../manifest.json', '/manifest.json', 'extension/manifest.json', 'popup/index.html']) {
    assert.equal(validateEntries([name, 'popup/index.html'], ['manifest.json', 'popup/index.html']), false)
  }
})

test('a timed stability run requires postflight evidence and complete sampling for resource review', () => {
  const zipSha256 = 'a'.repeat(64)
  const startedAt = '2026-01-01T00:00:00.000Z'
  const base = { zipSha256, versionInManifest: '0.5.1', profilerPid: 123, browserPid: 10, profile: 'fixture-profile', source: 'fixture-source' }
  const rows = [{ ...base, startedAt, event: 'start', elapsed: 0, trial: 'active', mode: 'idle', seconds: 28800 }]
  for (let seconds = 30; seconds <= 28800; seconds += 30) {
    const sample = { ...base, startedAt, elapsed: seconds * 1000, sampledAt: new Date(Date.parse(startedAt) + seconds * 1000).toISOString(),
      worker: false, intervalSeconds: 30, intervalCpuSeconds: seconds === 30 ? null : 3, liveCpuSeconds: seconds / 10,
      chromePrivateBytes: 1024, rendererWorkingSetBytes: 0,
      processInfo: [{ id: 10, type: 'browser', cpuTime: seconds / 10 }],
      memory: [{ Id: 10, PrivateMemorySize64: 1024, WorkingSet64: 512 }] }
    if ([3600, 14400, 28800].includes(seconds)) rows.push({ ...sample, event: 'checkpoint', targetSeconds: seconds })
    rows.push({ ...sample, event: seconds === 28800 ? 'complete' : 'sample' })
  }
  const runner = { zipSha256, version: '0.5.1', runnerPid: 100 }
  const status = [{ ...runner, event: 'launch', at: startedAt, elapsedSeconds: 0, profilerPid: 123 },
    { ...runner, event: 'complete', at: '2026-01-01T08:00:02.000Z', elapsedSeconds: 28802, checkpoints: [3600, 14400, 28800] }]
  assert.notEqual(analyze(rows, status, zipSha256).evidence, 'readyForResourceReview')
  const dynamic = compileProtectionRules(['blocked.example.test'])
  rows.push({ ...base, event: 'postflight', sampledAt: '2026-01-01T08:00:01.000Z', workerRestarted: true,
    loopbackVerified: true, rules: { dynamic, enabled: ['nexivail_ads', 'nexivail_trackers'] } })
  assert.equal(analyze(rows, status, zipSha256).evidence, 'readyForResourceReview')
  for (const change of [
    (samples) => { samples[1].processInfo[0].cpuTime = -1 },
    (samples) => { samples[2].intervalCpuSeconds = undefined },
    (samples) => { samples[2].liveCpuSeconds = Infinity },
    (samples) => { samples[2].intervalSeconds = 0.001 },
    (samples) => { samples[2].intervalCpuSeconds = 100000 },
    (samples) => { samples[2].memory[0].WorkingSet64 = -1 },
    (samples) => { samples[2].memory = [] },
    (samples) => { samples[2].memory[0].PrivateMemorySize64 = '1024' },
    (samples) => { samples[2].browserPid++ },
    (samples) => { samples[2].processInfo[0].id++ },
    (samples) => { samples[2].profilerPid++ },
    (samples) => { samples[2].versionInManifest = 'other' },
    (samples) => { samples[2].sampledAt = startedAt },
    (samples) => { samples[2].profile = 'other' },
    (samples) => { samples.find(row => row.event === 'checkpoint').intervalCpuSeconds = -1 },
    (samples) => { samples.splice(2, 0, { ...samples[2], event: 'error' }) },
    (samples) => { samples.splice(2, 0, samples[0]) },
    (samples) => { samples.splice(-1, 0, samples.at(-2)) },
    (samples) => { samples.at(-1).loopbackVerified = 'true' },
    (samples) => { samples.at(-1).rules.enabled = 'nexivail_ads,nexivail_trackers' },
    (samples) => { samples.at(-1).rules.dynamic[0].condition.resourceTypes.pop() },
    (samples) => { samples.at(-1).rules.dynamic[0].condition.requestDomains = ['elsewhere.test'] },
    (samples) => { samples.at(-1).rules = null },
    (_, events) => { events.splice(1, 0, { ...events[1], event: 'error' }) },
    (_, events) => { events.splice(1, 0, events[0]) },
    (_, events) => { events.push(events.at(-1)) },
    (_, events) => { events[1].runnerPid++ },
    (_, events) => { events[1].checkpoints = [3600, 3600, 28800] }
  ]) {
    const samples = structuredClone(rows)
    const events = structuredClone(status)
    change(samples, events)
    assert.notEqual(analyze(samples, events, zipSha256).evidence, 'readyForResourceReview', change.toString())
  }
  rows.at(-1).rules.dynamic = [{ ...dynamic[0], priority: 1 }]
  assert.equal(analyze(rows, status, zipSha256).functional, false)
  rows.at(-1).rules.dynamic = dynamic
  const gap = rows.filter(row => row.elapsed !== 60_000 && row.elapsed !== 90_000)
  assert.equal(analyze(gap, status, zipSha256).gaps, 1)
  assert.equal(analyze(gap, status, zipSha256).evidence, 'unverified')
  assert.equal(analyze(rows, status, 'incorrect').evidence, 'failed')
  assert.equal(analyze(rows, [status[0], { event: 'error', zipSha256 }], zipSha256).evidence, 'failed')
})
