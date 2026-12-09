---
title: Desktop app
slug: desktop-app
category: Getting started
order: 60
public: true
---

# Desktop app

The Windows app is Vault in a window of its own: no browser tabs or address
bar, a taskbar icon, and a tray icon. It is the same Vault underneath, so your
documents, account and settings are exactly what you see on the website, and
anything new on the site shows up in the app without an update. Windows only
for now.

## Installing

Download the installer (`Vault_…_x64-setup.exe`) from the project's GitHub
Releases page and run it. It installs for your user only, so there is no admin
prompt.

The installer is not code-signed yet, so Windows SmartScreen may show
**Windows protected your PC**. Choose **More info**, then **Run anyway**.

## Signing in

On the sign-in screen, choose **Sign in with your browser**. Your browser opens
and asks "Sign in to the Vault desktop app as …?". Choose **Continue** and the
app takes over. You sign in with GitHub or Google in the browser as usual, so
the app never handles your password.

## The window

Your workspace tabs are the title bar. Drag any empty space in the strip to
move the window, and double-click it to maximize. Minimize, maximize and close
sit at the right end. Browser shortcuts work here:

| Key | Does |
|---|---|
| `Ctrl` + `W` | Close tab (`Alt` + `W` still works) |
| `Ctrl` + `T` | New tab |
| `Ctrl` + `Tab` | Back to the tab you used last; press again to flip back |
| `Ctrl` + `PageDown` / `Ctrl` + `PageUp` | Next / previous tab in the strip |
| `Ctrl` + `Shift` + `T` | Reopen the last closed tab |

`Ctrl` + `Tab` works like `Alt` + `Tab` in Windows. Keep `Ctrl` held after
pressing `Tab` and your recent tabs appear as cards, most recent first, each
with its folder and first few lines. Press `Tab` (or `Shift` + `Tab`, or the
arrow keys) to move, and let go of `Ctrl` to switch to the highlighted tab. You
can also click a card. `Esc` closes the cards without switching.
`Ctrl` + `Shift` + `Tab` starts from the tab you used longest ago.

Zoom (`Ctrl` + `+`, `-`, `0`), find and `Ctrl` + `R` work as they do in a
browser. Windows snapping with `Win` + the arrow keys always works. If you want
the snap layouts flyout when you rest the pointer on the maximize button, turn
it on in **Settings → Desktop app**.

## The tray

Closing the window does not quit Vault. It keeps running in the tray, so it
opens instantly and quick capture keeps working. Click the tray icon to show or
hide the window, or right-click it for:

- **Open Vault**
- **Quick capture**
- **Launch at login**, to start Vault hidden in the tray with Windows
- **Quit Vault**

To make the close button quit the app instead, change it in
**Settings → Desktop app**.

## Quick capture

Press `Ctrl` + `Alt` + `Space` from any app and a small box appears. Type a
task and end it with any of: a date (`friday 3pm`), `!high`, `every week`, or
`#Document` to file it in that document. Press `Enter` to save it, or `Esc` to
dismiss. It needs the Tasks extension; if it is off, or you are signed out, the
box offers to open Vault instead.

Pick a different shortcut in **Settings → Desktop app**, or turn it off there.
If another program already uses the shortcut, Settings says so and the box will
not open until you choose another.

## Downloads

Downloads save straight to your Downloads folder with no save dialog. A message
in the app confirms it, with **Show in folder** to open the file in Explorer.
Downloading several files at once shows one message with a count.

## Updates

The app checks for a new version when it starts, and you can check any time
from **Settings → Desktop app**. Installing an update restarts the app. Most
changes to Vault itself need no update at all, because the app loads the live
site.

## Offline

With no connection the app says so and offers **Retry** and **Open cached
pages**, which shows pages you opened before. Editing offline is not supported.
