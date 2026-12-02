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
npm run dev          # debug build ("Vault Dev"); loads http://localhost:3000
npm run build:debug  # debug exe only, no installer
npm run build        # release build + NSIS installer (per-user)
```

`npm run dev` needs the web dev stack running (`AGENTS.md` §5); without it the
splash shows its offline screen. The first Rust build takes several minutes.
It passes `--no-dev-server` on purpose: otherwise the CLI serves `splash/` from
`http://127.0.0.1:1430`, an origin the navigation guard does not allow, and the
app would start in the system browser instead.

## Debug builds are a separate app

`npm run dev` and `npm run build:debug` pass `src-tauri/tauri.dev.conf.json`,
which makes a debug build **Vault Dev** (`com.ems-place.vault.dev`) with the
deep-link scheme `vault-dev://`. It has its own single-instance lock, WebView2
profile (`%LOCALAPPDATA%\com.ems-place.vault.dev`), window-state file and
scheme, so it runs next to an installed release app without touching it. A
debug build made without the overlay (plain `cargo build`) switches to that
identity at startup anyway (`ensure_dev_identity` in `main.rs`).

## Which server it loads

- **Release builds** always load `https://vault.ems-place.com`.
- **Debug builds** load `http://localhost:3000`, or the origin in
  `VAULT_DESKTOP_URL` (debug builds only; release ignores it):

  ```powershell
  $env:VAULT_DESKTOP_URL = "https://vault.ems-place.com"; npm run dev
  ```

Debug builds also grant that origin the same IPC permissions production has
(`REMOTE_PERMISSIONS` in `src/capability.rs`), at runtime; release binaries do
not contain that grant.

## What the site can call

`window.__TAURI__.core.invoke(…)` from the Vault origin (and the splash):

| Command | Returns | Does |
|---|---|---|
| `app_info` | `{ version, targetUrl, debug }` | Shell version and the origin it loads |
| `sign_in_start` | nothing | Starts the browser sign-in (below); rejects only if the browser cannot be opened |
| `window_minimize`, `window_toggle_maximize`, `window_close` | nothing | Caption buttons; close quits for now (slice 4: hide to tray) |
| `window_snap_layouts` | nothing | Opens the Windows 11 snap-layout flyout (sends Win+Z when the app is the foreground window) |
| `window_state` | `{ maximized, focused, fullscreen }` | Current window state |

The event `window-state` (same payload) is emitted to the main webview whenever
one of those values changes. Elements with `data-tauri-drag-region` move the
window and double-click maximizes (Tauri's built-in script; permissions
`core:window:allow-start-dragging` and `core:window:allow-internal-toggle-maximize`).
Nothing else is granted: no filesystem, shell, opener or other window commands.

The window has no native title bar (`decorations: false`, `shadow: true`):
Windows 11 keeps the rounded corners, shadow and resize borders. A lone Alt
tap would put such a window into an invisible keyboard-menu mode that
swallows the next key; the shell ignores that one message, as browsers do. A
drag request that arrives after the button is up (a quick or touch tap) would
leave tao's drag flag stuck and disable dragging; the shell drops it and resets
the flag. Both live in `window_controls::subclass`.

## Sign-in

`sign_in_start` keeps one PKCE attempt in memory (10 minutes) and opens
`{origin}/desktop/connect?challenge=…&state=…&scheme=vault` (`vault-dev` in
debug builds) in the system browser. The site redirects to
`vault://auth?code=…&state=…`; Windows starts the exe with that link, the
single-instance plugin hands it to the running app, and on a matching state the
window loads `{origin}/api/desktop/session?code=…&verifier=…` with a native
navigation (the server sees `Sec-Fetch-Site: none`). The app registers its
scheme for the current user at startup, so this works without the installer.
Debug builds print the connect URL to stderr; with a debug build running, a
link can be replayed by hand:
`Start-Process "vault-dev://auth?code=v1.x.y&state=<state from that line>"`.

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
- `src-tauri/src/auth.rs`: browser sign-in (PKCE, the deep link, the exchange).
- `src-tauri/src/window_controls.rs`: window commands, the `window-state`
  event, snap layouts, the window subclass (Alt tap, stale drags).
- `src-tauri/src/capability.rs`: the remote origin's permission list.
- `src-tauri/src/user_agent.rs`: appends `VaultDesktop/<version>` to the UA.
- `src-tauri/src/desktop_marker.js`: sets `<html data-desktop="<version>">`.
- `src-tauri/src/commands.rs`: `app_info`.
- `src-tauri/capabilities/main.json`: which origins may call them.
- `src-tauri/tauri.dev.conf.json`: the debug identity overlay.

Rust unit tests: `cargo test` in `src-tauri/`.

## Debugging the running app

WebView2 accepts a remote-debugging port, so Playwright or Edge DevTools can
attach to the real window:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
& "c:\Things\vault-desktop-target\debug\vault-desktop.exe"
# then chromium.connectOverCDP("http://127.0.0.1:9333")
```
