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
npm run build        # release build + NSIS installer (per-user); needs the updater key (below)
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
profile (`%LOCALAPPDATA%\com.ems-place.vault.dev`), window-state and settings
files (`%APPDATA%\com.ems-place.vault.dev`), scheme, launch-at-login entry
(`Run` value "Vault Dev"), tray icon (tooltip "Vault Dev") and notification
identity, so it runs next to an installed release app without touching it.
Two things it cannot have separately: the global hotkey (one app per chord
system-wide; whichever registers first wins, the other reports the chord as
taken) and the Downloads folder.

Other debug-only differences: it never checks for updates by itself, it
honours `VAULT_DESKTOP_URL` and `VAULT_DESKTOP_UPDATE_URL`, it has a console
window and prints diagnostics to stderr. A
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

`window.__TAURI__.core.invoke(…)`. Each window has its own grant
(`capabilities/main.json`, `capabilities/capture.json`, mirrored by
`REMOTE_PERMISSIONS` / `CAPTURE_PERMISSIONS` in `src/capability.rs`); neither
window can call the other's commands.

**Main window** (the Vault origin, and the splash):

| Command | Arguments | Returns | Does |
|---|---|---|---|
| `app_info` | | `{ version, targetUrl, debug }` | Shell version and the origin it loads |
| `sign_in_start` | | nothing | Starts the browser sign-in (below); rejects only if the browser cannot be opened |
| `window_minimize`, `window_toggle_maximize` | | nothing | Caption buttons |
| `window_close` | | nothing | A normal close request: hides to the tray, or quits when `closeToTray` is off |
| `window_snap_layouts` | | nothing | Opens the Windows 11 snap-layout flyout (sends Win+Z when the app is the foreground window) |
| `window_state` | | `{ maximized, focused, fullscreen }` | Current window state |
| `settings_get` | | `DesktopSettings` | Desktop settings (below) |
| `settings_set` | `{ patch: { closeToTray?, launchAtLogin?, captureShortcut? } }` | `DesktopSettings` | Changes them; unknown keys reject |
| `download_reveal` | `{ id }` | nothing | Shows a file downloaded this run in Explorer, selected; unknown ids do nothing |
| `update_check` | | `{ available, version, notes, error }` | Asks the update feed; `error` is a short sentence, never thrown |
| `update_install` | | never returns on success | Downloads, verifies and installs the update the last check found, then the app restarts; rejects with a sentence when there is nothing to install or it fails |

**Quick-capture popup** (window `capture`, the Vault origin only):
`capture_hide`, `capture_done` (also emits `capture-saved` to the main
window), `capture_open_main`. No arguments, return nothing.

Events (both windows may listen; `core:event:allow-listen`):

| Event | Payload | To |
|---|---|---|
| `window-state` | `{ maximized, focused, fullscreen }` | main, when one changes |
| `settings-changed` | `DesktopSettings` | main, when a setting changes outside the page (the tray checkbox) |
| `capture-shown` | none | capture, each time the popup is shown with its page loaded (and right after the page loads if it was still loading when shown) |
| `capture-saved` | none | main, after `capture_done` |
| `download-started` | `{ id, fileName }` | the window that started the download |
| `download-finished` | `{ id, fileName, success }` | same |
| `update-available` | `{ version }` | main; release builds only, once per launch, after the window has been on the Vault origin for a while |

Tauri delivers an event sent "to" a window to every listener registered with
the default target (`listen(name, cb)`), whatever window it is in. Pages that
must only hear their own window's events pass a target
(`listen(name, cb, { target: { kind: "WebviewWindow", label } })`).

`DesktopSettings` is `{ closeToTray: boolean, launchAtLogin: boolean,
captureShortcut: string | null, captureShortcutError: string | null }`.
`launchAtLogin` is the registry's real state. `captureShortcut` is an
accelerator: `Ctrl`, `Alt`, `Shift`, `Super` in that order, then one key
(`A`-`Z`, `0`-`9`, `F1`-`F24`, `Space`, `Enter`, `Tab`, `Backspace`, `Delete`,
`Insert`, `Home`, `End`, `PageUp`, `PageDown`, `Up`, `Down`, `Left`, `Right`),
with at least one of Ctrl, Alt or Super; `null` turns the hotkey off. A chord
that cannot be registered is still stored, and `captureShortcutError` says
why ("Ctrl+Alt+Space is already used by another app.").

Elements with `data-tauri-drag-region` move the window and double-click
maximizes (Tauri's built-in script; permissions
`core:window:allow-start-dragging` and `core:window:allow-internal-toggle-maximize`).
Nothing else is granted: no filesystem, shell, opener, notification,
autostart, global-shortcut, updater or other window commands. The
notification plugin replaces `window.Notification` in every page with a shim
whose calls are denied; the site does not use web notifications.

The window has no native title bar (`decorations: false`, `shadow: true`):
Windows 11 keeps the rounded corners, shadow and resize borders. A lone Alt
tap would put such a window into an invisible keyboard-menu mode that
swallows the next key; the shell ignores that one message, as browsers do. A
drag request that arrives after the button is up (a quick or touch tap) would
leave tao's drag flag stuck and disable dragging; the shell drops it and resets
the flag. Both live in `window_controls::subclass`.

## Tray, close and launch at login

- The tray icon (coloured tile, tooltip "Vault") toggles the main window on a
  left click (hide when it is in front, otherwise show and focus). Its menu:
  Open Vault, Quick capture, Launch at login (checkbox), Quit Vault.
- Closing the main window (the caption button, Alt+F4, the taskbar) hides it
  to the tray while `closeToTray` is on (default) and quits when it is off.
  The first hide shows one Windows notification ("Vault is still running…");
  `trayHintShown` in the settings file records it. Quit Vault always quits.
- A second launch, the tray, and an accepted sign-in link show, un-minimize
  and focus the main window even when hidden. A second launch with `--hidden`
  changes nothing.
- Launch at login (`tauri-plugin-autostart`) writes the per-user `Run` value
  named after the product, `<exe path> --hidden` (unquoted, as the plugin
  writes it); that launch starts in the
  tray. Turning it off also removes the `Explorer\StartupApproved\Run` value
  the plugin leaves behind. At startup an enabled entry is rewritten to point
  at the running exe.
- Settings live in `%APPDATA%\<identifier>\desktop-settings.json`, written
  atomically; a missing, corrupt or partly invalid file means defaults and is
  rewritten.

## Quick capture

A global hotkey (`captureShortcut`, default Ctrl+Alt+Space) or the tray's
Quick capture shows a frameless, always-on-top 680×180 popup on
`{origin}/desktop/capture`, centred on the monitor with the mouse cursor, 22%
down its work area. It is created hidden four seconds after launch so the
first use is instant. The hotkey again, Esc (the page calls `capture_hide`),
a save (`capture_done`) or clicking elsewhere hide it. After
`capture_open_main` (the page's "Open Vault" when signed out or Tasks is off)
it reloads on the next show, so it picks up the new state. If the server
cannot be reached, the popup shows a local "Vault can't be reached" page
(`splash/capture-offline.html`); Esc and clicking away still close it and the
next show tries again. It has the same User-Agent suffix, `data-desktop`
marker, navigation guard and Alt-tap fix as the main window.

## Downloads

Both windows save every download straight into the user's Downloads folder:
no prompt, no WebView2 flyout, and WebView2's "download multiple files?"
question is answered yes for the Vault origin (the bulk download is a run of
plain downloads). Names are sanitized (no separators or traversal, Windows
device names and forbidden characters handled, length capped) and made unique
("name (1).ext"). `download-started` / `download-finished` carry an id that
`download_reveal` accepts for this run only. Note: a Playwright
`connectOverCDP` session takes over downloads (GUID names, WebView2 flyout);
drive download tests over raw CDP instead.

## Updates and releases

The updater (`tauri-plugin-updater`) reads
`https://github.com/Emre-Bozkurt-xyz/the-vault/releases/latest/download/latest.json`
and verifies each download with the public key in `tauri.conf.json`
(`plugins.updater`). Release builds check in the background
(`updates::run_in_background`): once the main window has reached the site,
then every hour, and again on reopening from the tray once 15 minutes have
passed (`check_due`). A new version is downloaded and verified straight away
and the page gets `update-ready` ("Vault x.y.z is ready", Restart to update);
a failed download sends `update-available` (Install and restart) instead. Each
version is announced once per run. Settings → Desktop app checks on demand.
`update_install` runs the NSIS installer in passive mode with `/UPDATE`, which
closes the app, updates it in place and starts it again; it uses the
background download when it has one. Quitting Vault (tray Quit, or a close
that quits) with a downloaded update installs it without restarting
(`install_on_quit`). Both save the window state first, because the installer
ends the process before the normal shutdown.

The version has one source: `version` in `src-tauri/Cargo.toml` (Tauri uses
it when `tauri.conf.json` has none; `package.json`'s is not used). To cut a
release:

1. Bump `version` in `src-tauri/Cargo.toml` (e.g. `0.2.0`), commit and push.
2. Tag the commit `desktop-v0.2.0` and push the tag.
3. `.github/workflows/desktop-release.yml` builds the installer, its `.sig`
   and `latest.json` and attaches them to a **draft** GitHub release.
4. Publish the draft. Installed apps see it from their next check; the
   `latest/download` URL only serves published releases.

Signing: `bundle.createUpdaterArtifacts` is on, so `npm run build` needs
`TAURI_SIGNING_PRIVATE_KEY` (the key's contents or a path to it) and, if the
key has one, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; the workflow reads both
from Actions secrets. Debug builds (`build:debug`, `--no-bundle`) need
neither. The installer itself is not Authenticode-signed yet, so SmartScreen
asks once (More info → Run anyway).

An update installs to the installer's folder (`%LOCALAPPDATA%\Vault`). A
release exe run from elsewhere (e.g. `vault-desktop-target\release`) can
check, but installing an update installs the app there and starts that copy.

Debug builds only: `VAULT_DESKTOP_UPDATE_URL` replaces the feed (an `http://`
URL is allowed with a warning), e.g. a local `latest.json`.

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

- `splash/`: the only local pages (plain HTML/CSS/JS): the splash (instant
  paint, reachability check, offline screen) and the popup's offline page.
- `src-tauri/src/main.rs`: plugins, the main window, what every window gets
  (`shell_hooks`), debug-only grants.
- `src-tauri/src/settings.rs`: the settings file, `settings_get` / `settings_set`.
- `src-tauri/src/startup.rs`: launch at login and the hidden start.
- `src-tauri/src/tray.rs`: the tray icon and menu.
- `src-tauri/src/accelerator.rs`, `shortcut.rs`: the hotkey string and its registration.
- `src-tauri/src/capture.rs`: the quick-capture popup and its commands.
- `src-tauri/src/downloads.rs`: native downloads, names, `download_reveal`.
- `src-tauri/src/updates.rs`: `update_check`, `update_install`, the launch check.
- `src-tauri/src/config.rs`: which server to load.
- `src-tauri/src/navigation.rs`: where the window may navigate; everything else
  opens in the system browser.
- `src-tauri/src/auth.rs`: browser sign-in (PKCE, the deep link, the exchange).
- `src-tauri/src/window_controls.rs`: window commands, the `window-state`
  event, close-to-tray and quit, snap layouts, the window subclass (Alt tap,
  stale drags).
- `src-tauri/src/capability.rs`: the remote origin's permission list.
- `src-tauri/src/user_agent.rs`: appends `VaultDesktop/<version>` to the UA.
- `src-tauri/src/desktop_marker.js`: sets `<html data-desktop="<version>">`.
- `src-tauri/src/commands.rs`: `app_info`.
- `src-tauri/capabilities/main.json`, `capture.json`: which origins may call
  what, per window.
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
