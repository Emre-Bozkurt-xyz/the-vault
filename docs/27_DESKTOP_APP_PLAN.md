# Vault — Desktop App (Windows)

> **State, 2026-12-06:** Done. No open steps. The installer and a real update still need a try by the user (`docs/STATUS.md`). Status text elsewhere in this
> plan is older.

Date: 2026-12-01. Tracker: Phase 29.

**Status: plan agreed with the owner 2026-12-01 (every decision in §2, and the
questions in §16). All seven slices are implemented (2026-12-01); slices 1-3
and the website parts of all seven are deployed; `desktop-v0.1.0` was released
on GitHub the same day. Still to exercise: the installer on a real machine and
a real update (0.1.1); see §15.**

## 1. Goal

Give Vault the feel of a native desktop app on Windows, the way Notion has a
desktop app beside its website, without building a second product.

- Its own window, taskbar icon and tray icon; no browser chrome.
- Vault's tab strip is the title bar.
- The keyboard shortcuts a browser reserves (Ctrl+W, Ctrl+T, Ctrl+Tab) work.
- A system-wide hotkey captures a task from any app.
- Downloads just land in Downloads.
- It starts with Windows and stays out of the way in the tray.

Non-goals for this plan: offline editing, a native (non-web) UI, macOS and
Linux builds, a public download page, code signing. See §12.

## 2. Decisions

| # | Decision | Status |
|---|---|---|
| D1 | **Tauri v2 shell that loads the live site** (`https://vault.ems-place.com`), not a bundled copy of the app and not a native rewrite. Vault needs its server (server components, server actions, permission checks), so it cannot be bundled; loading the site means every web deploy reaches the desktop app at once and the shell itself rarely needs a release | Agreed |
| D2 | **Windows only** for now. macOS follows once the Windows version is comfortable; it needs a WKWebView (Safari engine) test pass of Live mode | Agreed |
| D3 | **Audience: the owner only at first.** The installer ships unsigned (one SmartScreen click-through). Signing and a public download page are deferred (§12) | Agreed |
| D4 | **The title bar is merged into the workspace tab strip**: no native title bar, window buttons at the right end of the tabs | Agreed |
| D5 | **Close hides to the tray**; the app keeps running. Quit from the tray menu. A desktop setting can make close quit instead | Agreed |
| D6 | **Native extras in v1**: global quick-capture hotkey, seamless downloads, launch at login. Task-due notifications are deferred | Agreed |
| D7 | **One window.** The workspace is a single-tab design whose tab and layout state live in cookies (`project-knowledge.md` §17); a second window would share and overwrite them. The quick-capture popup (D10) is a separate tiny window that does not touch that state | Agreed |
| D8 | **Sign-in happens in the system browser** and returns through a `vault://` deep link (§5). Google refuses OAuth inside embedded webviews, and one path for both providers is simpler than two | Agreed |
| D9 | **Desktop detection has two halves.** The shell appends `VaultDesktop/<version>` to the User-Agent, for server components that are already dynamic (e.g. the login page), and runs a document-start script that sets `data-desktop="<version>"` on `<html>` on every page, so CSS can switch with no flash and the root layout stays static (reading headers there would make every page dynamic). Neither authorizes anything | Agreed |
| D10 | **Quick capture is its own small always-on-top window** (Spotlight style) on a minimal `/desktop/capture` route, not the main window brought forward | Agreed |
| D11 | **The shell lives in `desktop/` with its own `package.json`**, outside the web app's dependencies, lint, tests, Docker context and deploy paths. Web code talks to it through `window.__TAURI__` (`withGlobalTauri`) behind one typed module, with no `@tauri-apps/*` dependency in the web bundle | Agreed |
| D12 | **The remote page gets a deliberately tiny native surface**: a handful of narrow custom commands, no filesystem, shell or arbitrary-URL access (§4.3) | Agreed |
| D13 | **Releases are built by GitHub Actions on a hosted Windows runner** from a `desktop-v*` tag and published to GitHub Releases (the repo is public), which also serves the auto-updater | Agreed |
| D14 | App name **Vault**, identifier `com.ems-place.vault`, deep-link scheme `vault://` | Agreed |

## 3. Findings this plan responds to

From the code as of 2026-12-01:

- **Auth** (`auth.ts`): GitHub and Google through Auth.js with **database
  sessions**, so a desktop session is one more `sessions` row and one cookie.
- **Single-use tokens already exist**: `lib/embed-boot-token.ts` signs a
  ≤60 s HMAC token and `server/embed.ts` consumes its `jti` atomically
  (`embed_boot_token_uses`). The desktop sign-in code copies that shape.
- **CSP** (`lib/security/csp.ts`, `proxy.ts`): production enforces only a
  minimal policy (`frame-ancestors`, `object-src`, `base-uri`, `form-action`);
  the strict nonce-based one with `connect-src 'self'` plus collab and R2 is
  still sent as **report-only**. Tauri's IPC tries a fetch to
  `http://ipc.localhost` first and falls back to `postMessage` when CSP blocks
  it; scripts Tauri injects are not subject to page CSP. **Verified in slice
  1**: today the fetch path works (each native call logs one report-only
  violation); with the strict policy enforced (simulated in the webview) the
  fetch is blocked once per page and calls go through `postMessage`, with the
  command allow-list still holding. Nothing on the site has to change, now or
  when the strict policy is enforced; adding the IPC origin to `connect-src`
  for desktop requests would only quiet the console.
- **Shortcuts** (`lib/shortcuts/registry.ts`): one registry with user
  overrides. `global.closeTab` is `Alt-w` only because browsers reserve
  Ctrl+W; `global.quickAddTask` (`Mod-Alt-t`) opens `QuickAddTaskDialog`.
- **Tab strip** (`components/workspace/WorkspaceTabBar.tsx`): a 40 px strip at
  the very top of the workspace, which is why the merged title bar is cheap.
  Pages outside the workspace shell (login, `/s/<token>`, public pages) have
  no strip and need a fallback bar.
- **PWA** (`app/manifest.ts`, `public/sw.js`): a service worker already keeps
  offline copies of visited pages; it works in WebView2 on an https origin.
- **Downloads** (`lib/bulk-download.ts`): bulk downloads are sequential plain
  downloads, so a native download handler makes them seamless with no web
  change.
- **Tooling**: Rust 1.93 and WebView2 158 are on the dev laptop. The root
  `package.json` is a deploy path, hence D11.

## 4. Architecture

### 4.1 Layout

```txt
desktop/
  package.json            @tauri-apps/cli only; scripts: dev, build
  src-tauri/
    tauri.conf.json       window, bundle (NSIS, per-user), updater, deep link
    capabilities/         main.json (remote origin), dev.json (localhost, dev builds only)
    src/                  main.rs, commands.rs, tray.rs, downloads.rs, auth.rs, shortcuts.rs
    icons/
  splash/                 the only local page: instant paint, connectivity check, offline screen
lib/desktop/              web side: bridge.ts (typed wrapper), detect.ts (UA + client check)
components/desktop/       WindowControls, FallbackTitleBar, DesktopSettingsSection
app/desktop/              connect/ (browser consent page), capture/ (quick-capture popup)
app/api/desktop/session/  exchanges a sign-in code for a session cookie
```

`desktop/` is added to `.dockerignore`, `.gitignore`, and the eslint, tsc and
vitest ignores. `desktop/**` is not a deploy path. Cargo's target directory
lives **outside the repo** (`c:\Things\vault-desktop-target`, i.e.
`../../../vault-desktop-target` in `desktop/src-tauri/.cargo/config.toml`), so
its thousands of churning files never sit under the Next dev server's file
watcher. Ignore globs for the shell must be root-anchored (`desktop/**`): a
`**/desktop/**` glob also hides `lib/desktop/`.

### 4.2 Startup and navigation

1. The window opens on the local **splash** page (Vault background, logo,
   window buttons), so something paints at once.
2. The splash checks `GET /api/health`. Reachable: it replaces itself with
   `/workspace`. Unreachable: it shows an offline screen with **Retry** and
   **Open cached pages** (navigates to the origin, where the service worker
   serves what it has).
3. **Navigation guard**: the main webview may only navigate within the Vault
   origin. Any other URL, and every `window.open`, opens in the system browser.
   Until slice 2 ships browser sign-in, `github.com` and `accounts.google.com`
   are allowed in the webview so the owner can sign in at all.
4. A second launch focuses the existing window (single instance) and forwards
   any `vault://` link to it.
5. Window size, position and maximized state are restored on launch.

### 4.3 The native surface (D12)

Capabilities grant IPC to `https://vault.ems-place.com/*` only (plus
`http://localhost:3000/*` in dev builds). Commands, all custom and narrow:

| Command | Does |
|---|---|
| `window_minimize`, `window_toggle_maximize`, `window_close` | Window buttons (`close` hides or quits per D5); dragging uses `data-tauri-drag-region` |
| `window_state` + a `window-state` event | Maximized/focused, for the button icons and inactive styling |
| `app_info` | Shell version, for Settings and update prompts |
| `settings_get`, `settings_set` | Desktop-local settings: close-to-tray, launch at login, the global hotkey chord |
| `sign_in_start` | Opens the browser sign-in (§5) |
| `open_external(url)` | http/https only |
| `download_reveal(id)` | Shows a file downloaded **this session** in Explorer; takes an id, never a path |
| `capture_hide`, `capture_done` | Quick-capture popup control |

An XSS on the site would reach exactly these, which is why none takes a path,
runs a program or opens an arbitrary scheme. This becomes a §18 invariant.

### 4.4 Web side

- `lib/desktop/detect.ts`: `isDesktopRequest(headers)` on the server (UA
  suffix), `isDesktop()` on the client (`data-desktop` on `<html>`, set by the
  shell's document-start script).
- `lib/desktop/bridge.ts`: the only module that touches `window.__TAURI__`;
  every call is a no-op in a browser.
- Desktop-only UI renders from those two; nothing else in the app knows about
  Tauri.

## 5. Sign-in (D8)

```txt
shell                         system browser                     Vault server
-----                         --------------                     ------------
sign_in_start
  make verifier + state
  open /desktop/connect?challenge=S256(verifier)&state=…  ──────▶ requires a session (else the normal
                                                                  login, then back here)
                              "Sign in to the Vault desktop
                               app as <name>?"  [Continue] ─────▶ POST (server action, CSRF-safe):
                                                                  mint code {jti, userId, challenge, exp ≤ 60 s}
                              ◀── redirect vault://auth?code=…&state=…
deep link arrives
  check state
  navigate webview to
  /api/desktop/session?code=…&verifier=… ────────────────────────▶ verify signature, expiry, S256(verifier);
                                                                  consume jti (single use); ban check;
                                                                  create an Auth.js `sessions` row;
                                                                  set the session cookie; 303 → /workspace
```

- The code is useless without the verifier, which never leaves the shell, so
  another program that registered `vault://` cannot use an intercepted code.
- The exchange route is `no-store`, `Referrer-Policy: no-referrer`,
  rate-limited, and returns the same generic failure for every bad input.
- On desktop the login page shows one **Sign in with your browser** button
  instead of the provider buttons.
- Signing out in the app ends only that session and returns to that page.
- Table `desktop_login_code_uses` (jti, expires_at), swept at each exchange
  like the embed one.
- Docs: `docs/04_AUTH_AND_PERMISSIONS.md` §14.6; tests run against real
  Postgres (replay, concurrent redemption, expiry, wrong verifier, banned
  user, another user's session).

As built (slice 2), where it differs from the sketch above:

- **The connect URL carries `scheme`** (`vault`, or `vault-dev` from debug
  builds; the server accepts `vault-dev` only outside production and rejects
  anything else). Debug builds are a separate app (`com.ems-place.vault.dev`,
  "Vault Dev", own profile and scheme) so they run beside the installed one.
- **Continue is a server action, and the page itself opens the deep link**
  (`window.location.href`, with an "Open Vault" fallback link). A form POST
  that redirected to the custom scheme would be blocked by the enforced
  `form-action 'self'`. The code never appears in an http(s) URL.
- **Login CSRF is closed with two checks on the exchange** (found in review:
  without them, anyone could mint a code for their own account and lure a
  victim's browser or app to the exchange URL, signing the victim in as the
  attacker). (1) Only a browser-initiated top-level navigation may redeem:
  `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest:
  document`, exact and required. The shell navigates natively
  (`WebviewWindow::navigate`), which WebView2 reports as `none` from both the
  splash and a Vault page; a link in a document is `same-origin`, a lure is
  `cross-site`. (2) A request that already carries another user's live session
  is refused. Neither refusal spends the code.
- **The shell never emits the deep link as an event** (the remote page may
  listen to app events); it is handled from the second instance's arguments in
  Rust, and the verifier and code are never logged. A wrong `state` does not
  cancel a pending attempt; an attempt expires after 10 minutes.
- **The service worker must stay out of the way.** In production the worker
  re-fetched the exchange navigation itself, so the server saw
  `Sec-Fetch-Site: same-origin` and refused every real sign-in ("That sign-in
  link expired or was already used"), while every local test passed because the
  worker is production-only. `public/sw.js` now leaves all `/api/` requests to
  the browser (fixed 2026-12-01, the day of the first release).
- The old return-URL check on `/login` let `/\host` through (an open redirect
  for already-signed-in visitors); `app/login/callback-url.ts` replaced it.

## 6. Title bar (D4)

- Window: `decorations: false`, `shadow: true` (keeps Windows 11 rounded
  corners, shadow and resize borders).
- `WorkspaceTabBar` on desktop: empty strip space is the drag region
  (double-click maximizes), and `WindowControls` (minimize, maximize/restore,
  close) sit at the right end, styled like Windows 11 caption buttons.
- `FallbackTitleBar`: a slim drag bar with the same controls, rendered by the
  root layout on desktop for every page without the workspace strip (login,
  share pages, public pages) and by the splash page.
- **Windows 11 snap layouts** (the flyout on hovering maximize) do not appear
  on web-drawn buttons. As built: resting the pointer on maximize for 500 ms
  calls `window_snap_layouts`, which sends Win+Z so Windows opens the flyout
  for the window. It works and snapping keeps focus, but it is not native:
  the flyout stays until a choice, a click or Esc rather than closing when the
  pointer leaves, it takes keyboard focus while open, and twice in testing
  closing it without a choice left another app focused. **Decided
  2026-12-01: opt-in**, off by default, a per-viewer preference
  (`vault:desktop-snap-hover` in localStorage, toggled from Settings → Desktop
  app in slice 4). Win+arrow works regardless; `tauri-plugin-decorum` (native
  buttons overlaid on the page) remains the alternative if this is not enough.
- **Drag regions**: empty strip space, the icon rail's empty space and the
  fallback bar carry `data-tauri-drag-region` (empty value = only that element;
  `"deep"` = its subtree; buttons, links and `role="tab"` never drag).
- **Two window bugs fixed in the shell's window subclass**: a lone Alt tap put
  the undecorated window into an invisible keyboard-menu mode that swallowed
  the next key and all pointer input; and a drag request arriving with the
  button already up (a touch tap) left tao's internal flag set, disabling
  dragging until restart.
- **`data-desktop` is kept alive**: React removes unknown `<html>` attributes
  when a page raises not-found after streaming (`/s/<bad token>`), so the
  marker script re-applies it through a MutationObserver.

## 7. App manners

Shortcuts (through the existing registry, with an optional `desktopBinding`):

| Action | Web | Desktop |
|---|---|---|
| Close tab | Alt+W | Ctrl+W (Alt+W still works) |
| New tab | none | Ctrl+T |
| Recent tab (MRU, switcher while held; 2026-12-08) | none | Ctrl+Tab / Ctrl+Shift+Tab |
| Next / previous tab in strip order | none | Ctrl+PageDown / Ctrl+PageUp (Ctrl+Tab until 2026-12-08) |
| Reopen closed tab | none | Ctrl+Shift+T |

Kept from the webview: zoom (Ctrl +/-/0), find, print, Ctrl+R to reload.
Removed in release builds: devtools, the browser context menu outside text
and editable content.

CSS, keyed on `data-desktop` and also applied to the installed PWA
(`display-mode: standalone`) where it makes sense: no text selection on
chrome (tabs, sidebars, toolbars, buttons), default cursor on controls, no
overscroll bounce.

## 8. Tray, close and launch at login (D5, D6)

- Tray menu: Open Vault, Quick capture, Launch at login (checkbox), Quit.
  Left-click toggles the window.
- Close: hide to tray by default; the first time, a one-off toast says Vault is
  still running in the tray.
- Launch at login: off by default, toggled from the tray or Settings; starts
  hidden in the tray.
- Settings → **Desktop app** (desktop only): close behaviour, launch at login,
  the global hotkey, shell version and update check.

## 9. Quick capture (D6, D10)

- A system-wide hotkey (default **Ctrl+Alt+Space**, changeable; registration
  failure is reported in Settings) shows a small frameless always-on-top
  window, centred on the active monitor.
- It loads `/desktop/capture`: the quick-add field with the same parsing and
  live chip preview as boards and tasks (`parseCapture`: `#tag`, `!high`,
  `@fri`, `every week`), saving to the inbox the way `QuickAddTaskDialog` does.
- Enter saves and hides; Esc or losing focus hides. The window is created on
  first use and then kept hidden, so it opens instantly.
- It shares the main window's session. Signed out: it shows "Open Vault to
  sign in".
- Needs the Tasks extension; without it the hotkey opens the main window.

## 10. Downloads (D6)

- The shell's download handler saves every download to the user's Downloads
  folder under a unique name, with no prompt, and reports progress.
- The web app shows a toast, "Saved to Downloads", with **Show in folder**
  (`download_reveal`). Bulk downloads show one toast with a count.
- No web download code changes: `runSequentialDownloads` and the zip routes
  work as they are.

## 11. Build, release, update

- **Dev**: `npm --prefix desktop run dev` opens the shell on
  `http://localhost:3000`, so it needs the dev stack (`AGENTS.md` §5). The
  script is `tauri dev --no-dev-server`: without the flag Tauri serves the
  splash from its own port, which the navigation guard rightly refuses. A debug
  build honours `VAULT_DESKTOP_URL` (e.g. production); a release build ignores
  it. The first Rust build takes several minutes and a few GB under
  `c:\Things\vault-desktop-target`.
- **Installer**: NSIS, per-user, no admin rights; WebView2 via the bootstrapper
  (Windows 11 ships it).
- **Release**: `.github/workflows/desktop-release.yml` on a `desktop-v*` tag,
  hosted `windows-latest` runner, publishes the installer and `latest.json` to
  GitHub Releases.
- **Updates**: the Tauri updater checks GitHub Releases on launch and from
  Settings; updates are verified with the updater's own signature key (free,
  private key in Actions secrets). This is separate from Windows code signing.
- Because the web app loads live, a shell release is only needed when native
  code changes.

## 12. Deferred

- Task-due notifications.
- Windows code signing and a public download page on the site.
- macOS (then Linux) builds.
- Offline editing (belongs in the web app: local Yjs storage, benefits the PWA too).
- More than one window.
- A configurable server URL for other self-hosters.
- A paste-a-code sign-in fallback if deep links prove unreliable.

## 13. Invariants (add to `docs/reference/invariants.md` as they ship)

- The remote origin's native commands never take a filesystem path, run a
  program or open a non-http(s) URL.
- Capabilities name the production origin only; `localhost` is granted in dev
  builds only.
- The desktop User-Agent switches UI and nothing else; no server decision that
  matters for security depends on it.
- A desktop sign-in code is single-use, expires within 60 s and is bound to the
  shell's PKCE verifier.
- Only `lib/desktop/bridge.ts` touches `window.__TAURI__`.
- `/api/desktop/session` redeems a code only for a browser-initiated top-level
  navigation (`Sec-Fetch-Site: none`), and never replaces another user's
  session. The shell must reach it with a native navigation, never
  `location.href` from a page.
- The shell never emits a sign-in link, code or verifier as an event or to a
  log; the remote origin can listen to app events.
- Debug builds keep their own identity and scheme (`vault-dev`); the server
  accepts that scheme only outside production.
- `desktop/` never enters the web image, the web lint/test runs or the deploy
  paths.

## 14. Testing

- **Rust unit tests**: URL allow-list, deep-link parsing and state check,
  unique download names, settings round trip.
- **Vitest**: the bridge's browser no-ops, desktop shortcut resolution, UA
  detection; the session exchange against real Postgres.
- **Playwright (existing suite)**: a `desktop` variant with the desktop UA and
  a stubbed `window.__TAURI__`: window controls render and call the bridge,
  Ctrl+W closes a tab, the fallback bar appears on `/s/<token>`, the capture
  route saves a task.
- **Real shell**: WebView2 accepts a remote-debugging port, so Playwright can
  attach to the running app for a smoke run; otherwise a manual checklist per
  slice (snap, tray, hotkey from another app, download, launch at login,
  update).

## 15. Slices

| # | Slice | Result |
|---|---|---|
| 1 | Shell | **Done 2026-12-01.** `desktop/` scaffold; splash and offline screen; loads the site; navigation guard; single instance; window state; desktop UA and `data-desktop`; the bridge; ignore rules. Native title bar for now. The CSP/IPC question is answered (§3). Notes for later slices: the main window is built in code (`create: false`) because the navigation hooks need it; new commands need an entry in `build.rs`, a permission in `capabilities/main.json` and the same grant in `grant_debug_target`; the window-state plugin saves size, position and maximized only; "Open cached pages" with nothing cached lands on the webview's error page with no way back |
| 2 | Sign-in | **Done 2026-12-01.** `/desktop/connect` (consent), `/api/desktop/session` (exchange), `sign_in_start` and the `vault://` link in the shell, the desktop login page, the login-CSRF defences, auth docs, DB and browser tests. Verified end to end in the real debug shell against the local stack. Not yet exercised: a release build, the installer's scheme registration |
| 3 | Title bar and manners | **Done 2026-12-01.** Undecorated window, caption buttons in the tab strip, the fallback bar, `window_*` commands and the `window-state` event, desktop default shortcuts (Ctrl+W/T/Tab/Shift+Tab/Shift+T, Alt+W kept), reopen closed tab, app-manners CSS, context-menu suppression. Snap layouts work through Win+Z with the caveats in §6 |
| 4 | Tray and startup | **Done 2026-12-01.** Settings file (`settings_get`/`settings_set`, `settings-changed`), tray icon and menu (Open Vault, Quick capture, Launch at login, Quit Vault), close hides to the tray with a one-time Windows notification, launch at login (per-user Run entry, `--hidden`), Settings → Desktop app. The reported launch-at-login state is the real registry state |
| 5 | Quick capture | **Done 2026-12-01.** Global hotkey from `captureShortcut` (registration failures surface as `captureShortcutError`), the `capture` window (680×180, always on top, on the cursor's monitor, hides on blur/Esc, own capability: only `capture_hide`/`capture_done`/`capture_open_main`), `/desktop/capture` (three states, never redirects), `capture-saved` refreshes task views. **The default Ctrl+Alt+Space is already taken on the owner's machine**; the owner picks another in Settings (open question: change the default?) |
| 6 | Downloads | **Done 2026-12-01.** Native handler for both windows: straight into Downloads, sanitized unique names, no prompt or flyout; WebView2's "download multiple files?" prompt is auto-allowed for the Vault origin only; `download-started`/`download-finished`, `download_reveal { id }` (ids of this run only, never a path); toasts with Show in folder, bursts folded into one |
| 7 | Release | **Code done 2026-12-01; not yet exercised.** Updater plugin (GitHub Releases endpoint, public key in the config, `update_check`/`update_install`, a launch check in release builds), `bundle.createUpdaterArtifacts`, `.github/workflows/desktop-release.yml` (tag `desktop-v*` → draft release with installer, `.sig` and `latest.json`; manual run = dry run; `CARGO_TARGET_DIR` pinned inside the workspace on CI), the user guide page. **Released 2026-12-01**: the secret is set, tag `desktop-v0.1.0` built on the workflow's first run, and the release is published (installer 3.8 MB, `.sig`, `latest.json`); the update endpoint serves 0.1.0. `latest.json` points at the GitHub API asset URL, which the updater downloads with `Accept: application/octet-stream`. Left: run the installer, then test a real update with 0.1.1 |

Each slice ends runnable, verified, documented and (web parts) deployed.
Slices 1-3 make it a usable daily app; 4-7 add the extras.

## 16. Questions settled 2026-12-01

1. Quick capture is a separate popup (D10).
2. The default global hotkey is Ctrl+Alt+Space.
3. The link scheme stays `vault://`.
4. Reopen closed tab (Ctrl+Shift+T) is in v1 (slice 3).
