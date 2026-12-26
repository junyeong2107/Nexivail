const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')
const { extensionRoot } = require('./profile-source.cjs')
const { sampleProcesses } = require('./windows-process-sample.cjs')

const parent = path.join(os.tmpdir(), 'Nexivail-0.5.1-stability')
const lock = path.join(parent, 'active.lock')

function argumentsFor([zip, hash, duration, mode, flag, ...rest]) {
  const seconds = Number(duration)
  if (!zip || typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash) || !/^\d+$/.test(duration ?? '') ||
      !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 28800 || !['idle', 'repeated', 'integrated'].includes(mode) ||
      (flag !== undefined && flag !== '--recover-lock') || rest.length) {
    throw Error('Usage: run-release-stability.cjs <zip> <expected-sha256> <seconds:1..28800> <idle|repeated|integrated> [--recover-lock]')
  }
  return { zip: path.resolve(zip), expected: hash.toLowerCase(), seconds, trial: mode === 'idle' ? 'active' : mode,
    recover: flag === '--recover-lock' }
}

async function processStart(pid) {
  const { processInfo } = await sampleProcesses([{ id: pid, type: 'node' }], Date.now())
  return processInfo[0]?.startTimeMs
}

async function ownerIsGone(pid, expectedStart) {
  try { process.kill(pid, 0) } catch (error) {
    if (error.code === 'ESRCH') return true
    throw error
  }
  if (expectedStart === undefined) return false
  const currentStart = await processStart(pid)
  return currentStart !== undefined && currentStart !== expectedStart
}

async function recoverable(contents, gone = ownerIsGone) {
  let records
  try { records = contents.trim().split(/\r?\n/).map(line => JSON.parse(line)) } catch { return false }
  const [owner, starting, profiler] = records
  const pid = value => Number.isSafeInteger(value) && value > 0
  if (!pid(owner?.pid) || records.length > 3) return false
  if (owner.phase === undefined) {
    return records.length === 1 && (owner.profilerPid === undefined || pid(owner.profilerPid)) &&
      await gone(owner.pid) && (owner.profilerPid === undefined || await gone(owner.profilerPid))
  }
  if (owner.phase !== 'preparing' || !pid(owner.startedAt)) return false
  if (records.length !== 1 && (starting?.phase !== 'spawning' || profiler?.phase !== 'running' ||
      !pid(profiler.pid) || !pid(profiler.startedAt) || profiler.pid === owner.pid)) return false
  return await gone(owner.pid, owner.startedAt) && (!profiler || await gone(profiler.pid, profiler.startedAt))
}

async function acquireLock(recover) {
  fs.mkdirSync(parent, { recursive: true })
  try { return fs.openSync(lock, 'wx') } catch (error) {
    if (error.code !== 'EEXIST' || !recover) throw error
  }
  // PID가 살아 있거나 확인할 수 없으면 회수하지 않는다. 오래된 파일은 진단용으로 보존한다.
  const guard = lock + '.recovery'
  const handle = fs.openSync(guard, 'wx')
  try {
    if (!await recoverable(fs.readFileSync(lock, 'utf8'))) throw Error('Lock owner is active or could not be verified')
    fs.renameSync(lock, path.join(parent, 'stale-' + randomUUID() + '.lock'))
    return fs.openSync(lock, 'wx')
  } finally {
    fs.closeSync(handle)
    fs.unlinkSync(guard)
  }
}

function validateEntries(entries, permitted) {
  if (!Array.isArray(entries) || entries.some(name => typeof name !== 'string')) return false
  const names = new Set(entries)
  return names.size === entries.length && entries.length === permitted.length && permitted.every(name => names.has(name))
}

function extractCandidate(archive, destination) {
  const permitted = fs.readFileSync(path.join(extensionRoot, 'package-files.txt'), 'utf8').trim().split(/\r?\n/)
  const tar = args => execFileSync('tar.exe', args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
  const entries = tar(['-tf', archive]).toString('utf8').trimEnd().split(/\r?\n/)
  if (!validateEntries(entries, permitted)) throw Error('Unexpected or duplicate ZIP entries')
  // 아카이브의 링크나 경로를 직접 풀지 않고 허용된 이름으로 읽은 바이트만 직접 기록한다.
  for (const name of permitted) {
    const target = path.join(destination, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, tar(['-xOf', archive, name]), { flag: 'wx' })
  }
}

async function main() {
  const { zip, expected, seconds, trial, recover } = argumentsFor(process.argv.slice(2))
  const stat = fs.statSync(zip)
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error('Invalid candidate ZIP')
  const bytes = fs.readFileSync(zip)
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('ZIP SHA-256 mismatch')
  // 동시 실행을 차단하고 이전 실행 폴더와 로그를 보존한다.
  const startedAt = await processStart(process.pid)
  if (startedAt === undefined) throw Error('Cannot identify the stability runner process')
  const handle = await acquireLock(recover)
  try {
    fs.writeFileSync(handle, JSON.stringify({ phase: 'preparing', pid: process.pid, startedAt }) + '\n')
    await runCandidate(handle, bytes, expected, seconds, trial)
  } finally {
    fs.closeSync(handle)
    fs.unlinkSync(lock)
  }
}

async function runCandidate(handle, bytes, expected, seconds, trial) {
  const runId = randomUUID()
  const run = fs.mkdtempSync(path.join(parent, 'run-'))
  const status = path.join(run, 'status.jsonl')
  const samples = path.join(run, 'samples.jsonl')
  const stopFile = path.join(run, 'stop.requested')
  const launchedAt = Date.now()
  let profilerPid
  const report = (event, fields = {}) => fs.appendFileSync(status, JSON.stringify({
    event, at: new Date().toISOString(), elapsedSeconds: (Date.now() - launchedAt) / 1000,
    version: '0.5.1', zipSha256: expected, runnerPid: process.pid, profilerPid, runId, seconds, trial,
    recordVersion: 1, mode: 'idle', ...fields
  }) + '\n')
  try {
    console.log(`Stability evidence: ${run}`)
    const localZip = path.join(run, 'Nexivail.zip')
    const source = fs.mkdtempSync(path.join(run, 'extension-'))
    fs.writeFileSync(localZip, bytes)
    extractCandidate(localZip, source)
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
    const permissions = ['activeTab', 'storage', 'declarativeNetRequest', 'scripting']
    if (manifest.manifest_version !== 3 || manifest.version !== '0.5.1' || manifest.host_permissions !== undefined ||
        !validateEntries(manifest.permissions ?? [], permissions) ||
        !validateEntries(manifest.optional_permissions ?? [], ['downloads']) ||
        !manifest.content_security_policy?.extension_pages?.includes("connect-src 'none'")) throw Error('Unexpected release manifest')
    const env = { ...process.env, NEX_PHASE31_SRC: source, NEX_PHASE35_STATE: trial,
      NEX_PHASE35_ACTIVITY: 'off', NEX_PHASE35_OUTPUT: samples, NEX_PHASE35_STOP_FILE: stopFile,
      NEX_PHASE35_ZIP_SHA256: expected, NEX_PHASE35_RUN_ID: runId }
    delete env.NEX_PHASE35_COMMIT
    const consoleLog = fs.openSync(path.join(run, 'profiler.log'), 'wx')
    try {
      fs.writeFileSync(handle, JSON.stringify({ phase: 'spawning', run, runId }) + '\n')
      let child
      const finished = new Promise(resolve => {
        child = spawn(process.execPath, [path.join(__dirname, 'profile-phase35.cjs'), 'idle', String(seconds)],
          { cwd: extensionRoot, env, windowsHide: true, stdio: ['ignore', consoleLog, consoleLog] })
        child.once('error', error => resolve({ error }))
        child.once('exit', (code, signal) => resolve({ code, signal }))
      })
      profilerPid = child.pid
      try {
        if (profilerPid !== undefined) {
          report('launch', { samples, stopFile })
          const startedAt = await processStart(profilerPid)
          if (startedAt !== undefined) {
            fs.writeFileSync(handle, JSON.stringify({ phase: 'running', pid: profilerPid, startedAt }) + '\n')
          }
        }
      } finally {
        // 기록 쓰기가 실패해도 자식이 끝나기 전에 잠금을 해제하지 않는다.
        await finished
      }
      const outcome = await finished
      if (outcome.error) throw outcome.error
      const rows = fs.existsSync(samples)
        ? fs.readFileSync(samples, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
      const last = rows.at(-1)
      const checkpoints = rows.filter(row => row.event === 'checkpoint').map(row => row.targetSeconds)
      if (outcome.code !== 0) throw Error(last?.reason ?? JSON.stringify(outcome))
      if (last?.event === 'stopped') report('stopped', { reason: last.reason, checkpoints })
      else if (last?.event === 'postflight' && last.loopbackVerified === true &&
          checkpoints.join() === [3600, 14400, 28800].filter(point => point <= seconds).join()) {
        report('complete', { checkpoints })
      } else throw Error('Missing checkpoints or DNR postflight')
    } finally { fs.closeSync(consoleLog) }
  } catch (error) {
    report('error', { reason: error.message })
    throw error
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { argumentsFor, recoverable, validateEntries }
