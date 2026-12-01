# Kills every Vault dev process if the dev stack runs away. Start it (in the
# background) whenever an agent starts `npm run dev`:
#
#   powershell -NoProfile -File scripts/dev-watchdog.ps1
#
# Process *count* is the runaway signal: a broken Turbopack cache once spawned
# ~1,600 PostCSS workers and froze the laptop. Memory is a backstop only; a
# cold first compile of a document route legitimately peaks around 4 GB (it
# was 12.5 GB before 2026-11-30), so the default limit is 20 GB of 32.
# It exits after a kill; the last sample is in "$Log.last".
param(
  [int]$MaxProcs = 40,
  [int]$MaxMB = 20000,
  [string]$Log = (Join-Path $env:TEMP "vault-dev-watchdog.log")
)

. (Join-Path $PSScriptRoot "dev-processes.ps1")

$peak = 0
while ($true) {
  $procs = @(Get-VaultDevProcesses)
  $count = $procs.Count
  $mb = [int](($procs | Measure-Object -Property WorkingSetSize -Sum).Sum / 1MB)
  if ($mb -gt $peak) { $peak = $mb }
  $stamp = Get-Date -Format "HH:mm:ss"
  if ($count -gt $MaxProcs -or $mb -gt $MaxMB) {
    "$stamp KILL count=$count mb=$mb" | Out-File -Append -Encoding utf8 $Log
    foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {} }
    exit 1
  }
  "$stamp ok count=$count mb=$mb peak=$peak" | Out-File -Encoding utf8 "$Log.last"
  Start-Sleep -Seconds 1
}
