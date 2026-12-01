# Shared by dev-watchdog.ps1 and dev-stop.ps1: the node processes that belong
# to this repo's dev stack (next dev and its workers, the collab server,
# Playwright runs). Matches the repo's own path, or collab-server.mjs (its
# command line is relative). Never widen this to generic patterns such as
# "run dev" or "npm-cli": that once killed an unrelated project's dev server.

$script:VaultRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Get-VaultDevProcesses {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $cmd = $_.CommandLine
    $cmd -and
      ($cmd.IndexOf($script:VaultRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd -like "*collab-server.mjs*") -and
      $cmd -notlike "*claude-code*"
  }
}
