# Stops the local dev stack: next dev and its workers, the collab server and
# the dev watchdog. Stopping the shell that ran `npm run dev` does NOT stop
# Next on Windows, so always finish with this:
#
#   powershell -NoProfile -File scripts/dev-stop.ps1
#
# Test runs, tsc and eslint are left alone (another agent may be running
# them). Pass -All to stop every node process of this repo as well.
param([switch]$All)

. (Join-Path $PSScriptRoot "dev-processes.ps1")

$watchdogs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like "*dev-watchdog.ps1*" -and $_.ProcessId -ne $PID })
$nodes = if ($All) {
  @(Get-VaultDevProcesses)
} else {
  @(Get-VaultDevProcesses | Where-Object {
    $_.CommandLine -match '[\\/]next[\\/]dist[\\/]' -or
    $_.CommandLine -match '[\\/]\.next[\\/]' -or
    $_.CommandLine -like "*collab-server.mjs*"
  })
}

foreach ($p in $watchdogs + $nodes) {
  try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {}
}

$left = @(Get-VaultDevServerProcesses).Count
"Stopped $($nodes.Count) node process(es) and $($watchdogs.Count) watchdog(s); $left dev server process(es) left."
