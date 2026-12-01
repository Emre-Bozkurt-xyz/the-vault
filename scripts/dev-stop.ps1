# Stops the local dev stack: next dev and its workers, the collab server, any
# Playwright run, and the dev watchdog. Stopping the shell that ran
# `npm run dev` does NOT stop Next on Windows, so always finish with this:
#
#   powershell -NoProfile -File scripts/dev-stop.ps1

. (Join-Path $PSScriptRoot "dev-processes.ps1")

$watchdogs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like "*dev-watchdog.ps1*" -and $_.ProcessId -ne $PID })
$nodes = @(Get-VaultDevProcesses)

foreach ($p in $watchdogs + $nodes) {
  try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {}
}

$left = @(Get-VaultDevProcesses).Count
"Stopped $($nodes.Count) node process(es) and $($watchdogs.Count) watchdog(s); $left left."
