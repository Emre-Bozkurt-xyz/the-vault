# Shared by dev-watchdog.ps1 and dev-stop.ps1: the node processes that belong
# to this repo. Matches the repo's own path, or collab-server.mjs (its command
# line is relative). Never widen this to generic patterns such as "run dev" or
# "npm-cli": that once killed an unrelated project's dev server.

$script:VaultRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

# Every node process of this repo: the dev server and its workers, the collab
# server, and also test runs, tsc, eslint and Playwright.
function Get-VaultDevProcesses {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $cmd = $_.CommandLine
    $cmd -and
      ($cmd.IndexOf($script:VaultRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd -like "*collab-server.mjs*") -and
      $cmd -notlike "*claude-code*"
  }
}

# Only the Next dev server's own tree: `next dev`, its server process and the
# Turbopack/PostCSS workers under .next. This is what can run away. Test
# runners are excluded on purpose: several agents running vitest at once is
# 60+ node processes and perfectly healthy.
function Get-VaultDevServerProcesses {
  Get-VaultDevProcesses | Where-Object {
    $_.CommandLine -match '[\\/]next[\\/]dist[\\/]' -or $_.CommandLine -match '[\\/]\.next[\\/]'
  }
}
