param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$Sha256,
    [Parameter(Mandatory)][ValidateRange(1, 28800)][int]$Seconds,
    [Parameter(Mandatory)][ValidateSet('idle', 'repeated', 'integrated')][string]$Mode,
    [switch]$RecoverLock,
    [string]$NodePath = 'node.exe'
)

$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'run-release-stability.cjs'
# IDE와 별개로 연 Windows PowerShell에서 실행한다.
$runnerArgs = @($runner, (Resolve-Path -LiteralPath $Zip).Path, $Sha256, $Seconds, $Mode)
if ($RecoverLock) { $runnerArgs += '--recover-lock' }
& $NodePath @runnerArgs
exit $LASTEXITCODE
