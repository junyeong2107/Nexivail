const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')

const project = path.resolve(__dirname, '..')
const expected = '79dae3dd816139fd808afe25932ecdd66500a67239f29e47cf0af20794eeb41b'
const parent = path.join(os.tmpdir(), 'Nexivail-0.5.1-stability')
const lock = path.join(parent, 'active.lock')
fs.mkdirSync(parent, { recursive: true })

async function main() {
  // 동시 실행을 차단하고 이전 실행 폴더와 로그를 보존한다.
  const handle = fs.openSync(lock, 'wx')
  const run = fs.mkdtempSync(path.join(parent, 'run-'))
  const status = path.join(run, 'status.jsonl')
  const samples = path.join(run, 'samples.jsonl')
  const stopFile = path.join(run, 'stop.requested')
  const launchedAt = Date.now()
  const report = (event, fields = {}) => fs.appendFileSync(status, JSON.stringify({
    event, at: new Date().toISOString(), elapsedSeconds: (Date.now() - launchedAt) / 1000,
    version: '0.5.1', zipSha256: expected, runnerPid: process.pid, ...fields
  }) + '\n')
  try {
    fs.writeFileSync(handle, JSON.stringify({ pid: process.pid, run }))
    const zip = fs.readFileSync(path.join(project, 'dist', 'Nexivail.zip'))
    if (createHash('sha256').update(zip).digest('hex') !== expected) throw Error('ZIP SHA-256 mismatch')
    const localZip = path.join(run, 'Nexivail.zip')
    const source = fs.mkdtempSync(path.join(run, 'extension-'))
    fs.writeFileSync(localZip, zip)
    execFileSync('tar.exe', ['-xf', localZip, '-C', source], { windowsHide: true })
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
    if (manifest.version !== '0.5.1' || manifest.host_permissions?.length) throw Error('Unexpected release manifest')
    const env = { ...process.env, NEX_PHASE31_SRC: source, NEX_PHASE35_STATE: 'active',
      NEX_PHASE35_ACTIVITY: 'off', NEX_PHASE35_OUTPUT: samples, NEX_PHASE35_STOP_FILE: stopFile,
      NEX_PHASE35_ZIP_SHA256: expected }
    delete env.NEX_PHASE31_OLD
    delete env.NEX_PHASE35_COMMIT
    const consoleLog = fs.openSync(path.join(run, 'profiler.log'), 'wx')
    try {
      const outcome = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(__dirname, 'profile-phase35.cjs'), 'idle', '28800'],
          { cwd: project, env, windowsHide: true, stdio: ['ignore', consoleLog, consoleLog] })
        child.once('error', reject)
        child.once('exit', (code, signal) => resolve({ code, signal }))
        report('launch', { profilerPid: child.pid, samples, stopFile })
      })
      const rows = fs.existsSync(samples)
        ? fs.readFileSync(samples, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
      const last = rows.at(-1)
      const checkpoints = rows.filter(row => row.event === 'checkpoint').map(row => row.targetSeconds)
      if (outcome.code !== 0) throw Error(last?.reason ?? JSON.stringify(outcome))
      if (last?.event === 'stopped') report('stopped', { reason: last.reason, checkpoints })
      else if (last?.event === 'postflight' && last.loopbackVerified === true && checkpoints.join() === '3600,14400,28800') {
        report('complete', { checkpoints })
      } else throw Error('Missing checkpoints or DNR postflight')
    } finally { fs.closeSync(consoleLog) }
  } catch (error) {
    report('error', { reason: error.message })
    throw error
  } finally {
    fs.closeSync(handle)
    fs.unlinkSync(lock)
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
