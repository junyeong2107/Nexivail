const { execFile } = require('node:child_process')
const { promisify } = require('node:util')

const run = promisify(execFile)
const valid = value => Number.isFinite(value) && value >= 0
const identity = item => `${item.type}:${item.id}:${item.startTimeMs ?? ''}`

function joinProcesses(chrome, windows, listedAt) {
  const byId = new Map(windows.map(row => [row.Id, row]))
  const processInfo = []
  const memory = []
  const missing = []
  for (const { id, type } of chrome) {
    const item = byId.get(id)
    if (!item || item.status !== 'ok' || !valid(item.startTimeMs) ||
        !valid(item.cpuTime) || !valid(item.privateBytes) || !valid(item.workingSet)) {
      missing.push({ id, reason: item?.status === 'absent' ? 'absent' : 'unavailable' })
    } else if (item.startTimeMs > listedAt) {
      missing.push({ id, reason: 'pid-replaced' })
    } else {
      processInfo.push({ id, type, cpuTime: item.cpuTime, startTimeMs: item.startTimeMs })
      memory.push({ Id: id, PrivateMemorySize64: item.privateBytes, WorkingSet64: item.workingSet })
    }
  }
  return { processInfo, memory, missing }
}

async function sampleProcesses(chrome, listedAt) {
  const ids = chrome.map(item => item.id)
  if (!ids.every(id => Number.isSafeInteger(id) && id > 0)) throw Error('Invalid Chrome process list')
  if (!ids.length) return joinProcesses(chrome, [], listedAt)
  // CPU와 메모리를 같은 Windows 프로세스에서 읽어 다른 세대의 PID와 섞이지 않게 한다.
  const script = `$ids = @(${ids.join(',')})
    $rows = foreach ($id in $ids) {
      try {
        $p = Get-Process -Id $id -ErrorAction Stop
        $started = [DateTimeOffset]($p.StartTime)
        $cpu = $p.TotalProcessorTime
        $privateBytes = $p.PrivateMemorySize64
        $workingSet = $p.WorkingSet64
        if ($p.HasExited) { @{ Id = $id; status = 'absent' }; continue }
        if ($null -eq $cpu) { @{ Id = $id; status = 'unavailable' }; continue }
        @{ Id = $id; status = 'ok'; startTimeMs = $started.ToUnixTimeMilliseconds()
           cpuTime = $cpu.TotalSeconds; privateBytes = $privateBytes; workingSet = $workingSet }
      } catch {
        $status = if ($_.CategoryInfo.Category -eq 'ObjectNotFound') { 'absent' } else { 'unavailable' }
        @{ Id = $id; status = $status }
      }
    }
    ConvertTo-Json -InputObject @($rows) -Compress`
  let rows
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 10_000
    })
    const data = JSON.parse(stdout)
    rows = Array.isArray(data) ? data : data ? [data] : []
  } catch {
    rows = []
  }
  return joinProcesses(chrome, rows, listedAt)
}

module.exports = { identity, joinProcesses, sampleProcesses }
