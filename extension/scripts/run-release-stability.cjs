const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')
const { extensionRoot } = require('./profile-source.cjs')

const parent = path.join(os.tmpdir(), 'Nexivail-0.5.1-stability')
const lock = path.join(parent, 'active.lock')

function argumentsFor([zip, hash, duration, mode, flag, ...rest]) {
  const seconds = Number(duration)
  if (!zip || typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash) || !/^\d+$/.test(duration ?? '') ||
      !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 28800 || !['idle', 'repeated'].includes(mode) ||
      (flag !== undefined && flag !== '--recover-lock') || rest.length) {
    throw Error('Usage: run-release-stability.cjs <zip> <expected-sha256> <seconds:1..28800> <idle|repeated> [--recover-lock]')
  }
  return { zip: path.resolve(zip), expected: hash.toLowerCase(), seconds, trial: mode === 'idle' ? 'active' : mode,
    recover: flag === '--recover-lock' }
}

function acquireLock(recover) {
  fs.mkdirSync(parent, { recursive: true })
  try { return fs.openSync(lock, 'wx') } catch (error) {
    if (error.code !== 'EEXIST' || !recover) throw error
  }
  // PID가 살아 있거나 확인할 수 없으면 회수하지 않는다. 오래된 파일은 진단용으로 보존한다.
  const guard = lock + '.recovery'
  const handle = fs.openSync(guard, 'wx')
  try {
    const { pid, profilerPid } = JSON.parse(fs.readFileSync(lock, 'utf8'))
    for (const owner of profilerPid === undefined ? [pid] : [pid, profilerPid]) {
      if (!Number.isSafeInteger(owner) || owner < 1) throw Error('Unknown lock owner')
      try {
        process.kill(owner, 0)
        throw Error('Stability runner or profiler is still active')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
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
  const handle = acquireLock(recover)
  try {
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
  const report = (event, fields = {}) => fs.appendFileSync(status, JSON.stringify({
    event, at: new Date().toISOString(), elapsedSeconds: (Date.now() - launchedAt) / 1000,
    version: '0.5.1', zipSha256: expected, runnerPid: process.pid, runId, seconds, trial, ...fields
  }) + '\n')
  try {
    fs.writeFileSync(handle, JSON.stringify({ pid: process.pid, run, runId }))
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
    delete env.NEX_PHASE31_OLD
    delete env.NEX_PHASE35_COMMIT
    const consoleLog = fs.openSync(path.join(run, 'profiler.log'), 'wx')
    try {
      const outcome = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(__dirname, 'profile-phase35.cjs'), 'idle', String(seconds)],
          { cwd: extensionRoot, env, windowsHide: true, stdio: ['ignore', consoleLog, consoleLog] })
        child.once('error', reject)
        child.once('exit', (code, signal) => resolve({ code, signal }))
        fs.ftruncateSync(handle, 0)
        fs.writeSync(handle, JSON.stringify({ pid: process.pid, profilerPid: child.pid, run, runId }), 0, 'utf8')
        report('launch', { profilerPid: child.pid, samples, stopFile })
      })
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
module.exports = { argumentsFor, validateEntries }
