import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze } from '../scripts/analyze-release-stability.cjs'
import { compileProtectionRules } from '../src/core/rule-compiler.mjs'

test('a timed stability run requires postflight evidence and complete sampling for resource review', () => {
  const zipSha256 = 'fixture-hash'
  const startedAt = '2026-01-01T00:00:00.000Z'
  const base = { zipSha256, versionInManifest: '0.5.1', profilerPid: 123 }
  const rows = [{ ...base, startedAt, event: 'start', trial: 'active', mode: 'idle', seconds: 28800 }]
  for (let seconds = 30; seconds <= 28800; seconds += 30) {
    const sample = { ...base, elapsed: seconds * 1000, sampledAt: new Date(Date.parse(startedAt) + seconds * 1000).toISOString(),
      processInfo: [{ id: 10, type: 'browser', cpuTime: seconds / 10 }], memory: [{ Id: 10, PrivateMemorySize64: 1024 }] }
    if ([3600, 14400, 28800].includes(seconds)) rows.push({ ...sample, event: 'checkpoint', targetSeconds: seconds })
    rows.push({ ...sample, event: seconds === 28800 ? 'complete' : 'sample' })
  }
  const status = [{ event: 'launch', at: startedAt, zipSha256, version: '0.5.1', profilerPid: 123 }, { event: 'complete', zipSha256 }]
  assert.equal(analyze(rows, status, zipSha256).evidence, 'unverified')
  const dynamic = compileProtectionRules(['blocked.example.test'])
  rows.push({ ...base, event: 'postflight', loopbackVerified: true, rules: { dynamic, enabled: ['nexivail_ads', 'nexivail_trackers'] } })
  assert.equal(analyze(rows, status, zipSha256).evidence, 'readyForResourceReview')
  rows.at(-1).rules.dynamic = [{ ...dynamic[0], priority: 1 }]
  assert.equal(analyze(rows, status, zipSha256).functional, false)
  rows.at(-1).rules.dynamic = dynamic
  const gap = rows.filter(row => row.elapsed !== 60_000 && row.elapsed !== 90_000)
  assert.equal(analyze(gap, status, zipSha256).gaps, 1)
  assert.equal(analyze(gap, status, zipSha256).evidence, 'unverified')
  assert.equal(analyze(rows, status, 'incorrect').evidence, 'failed')
  assert.equal(analyze(rows, [status[0], { event: 'error', zipSha256 }], zipSha256).evidence, 'failed')
})
