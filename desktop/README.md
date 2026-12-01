# Vault desktop (Windows)

A Tauri v2 shell that opens the live Vault site in its own window. It does not
bundle the web app: the window starts on a local splash page
(`splash/`), checks that the server answers, then loads it. Plan and
decisions: `docs/27_DESKTOP_APP_PLAN.md`.

This folder has its own `package.json` and is not part of the web app's
dependencies, lint, tests, Docker image or deploy.

## Run

Needs Rust (stable) and the WebView2 runtime (ships with Windows 11).

```sh
cd desktop
npm install
npm run dev                          # debug build; loads http://localhost:3000
npm run build                        # release build + NSIS installer (per-user)
npx tauri build --debug --no-bundle  # debug exe only, no installer
```

`npm run dev` needs the web dev stack running (`AGENTS.md` §5); without it the
splash shows its offline screen. The first Rust build takes several minutes.
It passes `--no-dev-server` on purpose: otherwise the CLI serves `splash/` from
`http://127.0.0.1:1430`, an origin the navigation guard does not allow, and the
app would start in the system browser instead.

## Which server it loads

- **Release builds** always load `https://vault.ems-place.com`.
- **Debug builds** load `http://localhost:3000`, or the origin in
  `VAULT_DESKTOP_URL` (debug builds only; release ignores it):

  ```powershell
  $env:VAULT_DESKTOP_URL = "https://vault.ems-place.com"; npm run dev
  ```

Debug builds also grant that origin the same IPC permission production has
(`app_info` only), at runtime; release binaries do not contain that grant.

## Build output

Cargo's target directory is **outside the repo**, at
`c:\Things\vault-desktop-target` (set in `src-tauri/.cargo/config.toml`), so
the Next dev server's file watcher never sees build churn. The exe lands in
`vault-desktop-target\debug\` or `\release\`, and the installer under
`release\bundle\nsis\`.

## Layout

- `splash/`: the only local page (plain HTML/CSS/JS): instant paint,
  reachability check, offline screen.
- `src-tauri/src/main.rs`: plugins, the main window, debug-only grants.
- `src-tauri/src/config.rs`: which server to load.
- `src-tauri/src/navigation.rs`: where the window may navigate; everything else
  opens in the system browser.
- `src-tauri/src/user_agent.rs`: appends `VaultDesktop/<version>` to the UA.
- `src-tauri/src/desktop_marker.js`: sets `<html data-desktop="<version>">`.
- `src-tauri/src/commands.rs`: the native commands web code may call.
- `src-tauri/capabilities/main.json`: which origins may call them.

Rust unit tests: `cargo test` in `src-tauri/`.

## Debugging the running app

WebView2 accepts a remote-debugging port, so Playwright or Edge DevTools can
attach to the real window:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
& "c:\Things\vault-desktop-target\debug\vault-desktop.exe"
# then chromium.connectOverCDP("http://127.0.0.1:9333")
```
