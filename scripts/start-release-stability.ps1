param([string]$NodePath = 'node.exe')

$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'run-release-stability.cjs'
# IDE와 별개로 연 Windows PowerShell에서 실행한다.
& $NodePath $runner
exit $LASTEXITCODE
