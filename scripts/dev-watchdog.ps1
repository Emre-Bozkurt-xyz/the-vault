# Kills the Vault dev server if it runs away. Start it (in the background)
# whenever an agent starts `npm run dev`:
#
#   powershell -NoProfile -File scripts/dev-watchdog.ps1
#
# Two limits:
# - Process count of the dev server's OWN tree (next dev and its .next
#   workers): a broken Turbopack cache once spawned ~1,600 PostCSS workers and
#   froze the laptop. A healthy tree is about 4 processes. Test runs are not
#   counted (several agents running vitest at once is dozens of healthy node
#   processes), and over the limit only the dev server tree dies, so their
#   runs survive. After a kill, delete `.next/dev` before restarting: a
#   force-killed server leaves a corrupt cache, and the next start panics
#   ("Every task must have a task type") and bursts workers again within
#   seconds (seen 2026-12-01).
# - Total memory of every repo node process, as a backstop. A cold first
#   compile of a document route peaks around 4 GB; the default is 20 GB of 32.
#   Over the limit, every repo node process dies.
# It exits after a kill; the last sample is in "$Log.last".
param(
  [int]$MaxServerProcs = 40,
  [int]$MaxMB = 20000,
  [string]$Log = (Join-Path $env:TEMP "vault-dev-watchdog.log")
)

. (Join-Path $PSScriptRoot "dev-processes.ps1")

function Stop-All($procs) {
  foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {} }
}

$peak = 0
while ($true) {
  $all = @(Get-VaultDevProcesses)
  $server = @($all | Where-Object {
    $_.CommandLine -match '[\\/]next[\\/]dist[\\/]' -or $_.CommandLine -match '[\\/]\.next[\\/]'
  })
  $mb = [int](($all | Measure-Object -Property WorkingSetSize -Sum).Sum / 1MB)
  if ($mb -gt $peak) { $peak = $mb }
  $stamp = Get-Date -Format "HH:mm:ss"
  if ($server.Count -gt $MaxServerProcs) {
    "$stamp KILL dev server: server=$($server.Count) all=$($all.Count) mb=$mb" | Out-File -Append -Encoding utf8 $Log
    Stop-All $server
    exit 1
  }
  if ($mb -gt $MaxMB) {
    "$stamp KILL everything: server=$($server.Count) all=$($all.Count) mb=$mb" | Out-File -Append -Encoding utf8 $Log
    Stop-All $all
    exit 1
  }
  "$stamp ok server=$($server.Count) all=$($all.Count) mb=$mb peak=$peak" | Out-File -Encoding utf8 "$Log.last"
  Start-Sleep -Seconds 1
}
