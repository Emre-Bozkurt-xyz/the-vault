//! The undecorated window's controls (plan §6): the caption-button commands,
//! the `window-state` event the web title bar draws from, and the snap-layout
//! flyout. Dragging itself is Tauri's built-in `data-tauri-drag-region`
//! handling; resizing from the edges is native (tao keeps the resize frame of
//! an undecorated window that has a shadow).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewWindow, WindowEvent};

pub const STATE_EVENT: &str = "window-state";

/// Payload of `window_state` and of the `window-state` event.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub maximized: bool,
    pub focused: bool,
    pub fullscreen: bool,
}

/// The last state sent to the page, so the event fires only on a change.
#[derive(Default)]
pub struct StateTracker(Mutex<Option<WindowState>>);

impl StateTracker {
    /// Records `next`; true when it differs from the last recorded state.
    pub fn update(&self, next: WindowState) -> bool {
        let mut last = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if *last == Some(next) {
            return false;
        }
        *last = Some(next);
        true
    }

    fn last(&self) -> Option<WindowState> {
        *self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Reads the window's state. While minimized, Windows reports the window as
/// not maximized; keep the last known value so the page does not flip its
/// maximize/restore icon behind a minimized window.
fn read_state<R: Runtime>(
    window: &WebviewWindow<R>,
    focused: Option<bool>,
    last: Option<WindowState>,
) -> WindowState {
    let minimized = window.is_minimized().unwrap_or(false);
    let maximized = match (minimized, last) {
        (true, Some(last)) => last.maximized,
        _ => window.is_maximized().unwrap_or(false),
    };
    WindowState {
        maximized,
        focused: focused.unwrap_or_else(|| window.is_focused().unwrap_or(false)),
        fullscreen: window.is_fullscreen().unwrap_or(false),
    }
}

/// Wires the `window-state` event to the main window's events.
pub fn track_state<R: Runtime>(window: &WebviewWindow<R>) {
    let handle = window.clone();
    window.on_window_event(move |event| {
        let focused = match event {
            WindowEvent::Focused(focused) => Some(*focused),
            // Maximize, restore, snap, double-click and fullscreen all resize.
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => None,
            _ => return,
        };
        sync_page_visibility(&handle);
        let tracker = handle.state::<StateTracker>();
        let state = read_state(&handle, focused, tracker.last());
        if tracker.update(state) {
            let target = EventTarget::webview_window(handle.label());
            if let Err(err) = handle.emit_to(target, STATE_EVENT, state) {
                eprintln!("[vault] could not emit {STATE_EVENT}: {err}");
            }
        }
    });
}

#[tauri::command]
pub fn window_state<R: Runtime>(window: WebviewWindow<R>) -> WindowState {
    let tracker = window.state::<StateTracker>();
    let state = read_state(&window, None, tracker.last());
    tracker.update(state);
    state
}

#[tauri::command]
pub fn window_minimize<R: Runtime>(window: WebviewWindow<R>) {
    log_err("minimize", window.minimize());
}

#[tauri::command]
pub fn window_toggle_maximize<R: Runtime>(window: WebviewWindow<R>) {
    let result = match window.is_maximized() {
        Ok(true) => window.unmaximize(),
        Ok(false) => window.maximize(),
        Err(err) => Err(err),
    };
    log_err("toggle maximize", result);
}

#[tauri::command]
pub fn window_close<R: Runtime>(window: WebviewWindow<R>) {
    close_window(&window);
}

/// What the close button does: a normal close request, which
/// `handle_close_request` turns into hide-to-tray or quit (D5), exactly as
/// for Alt+F4 or the taskbar's Close window.
pub fn close_window<R: Runtime>(window: &WebviewWindow<R>) {
    log_err("close", window.close());
}

/// Set by Quit Vault, so no close request on the way out is turned into a hide.
#[derive(Default)]
pub struct Quitting(AtomicBool);

/// Quits the app (tray: Quit Vault). Never swallowed by close-to-tray.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Quitting>().0.store(true, Ordering::SeqCst);
    // A downloaded update installs now; on success the process ends here.
    if crate::updates::install_on_quit(app) {
        return;
    }
    app.exit(0);
}

/// The main window's close requests: hide to the tray when `closeToTray` is
/// on (showing the one-time hint the first time), otherwise quit.
pub fn handle_close_request<R: Runtime>(window: &WebviewWindow<R>, api: &tauri::CloseRequestApi) {
    let app = window.app_handle();
    if app.state::<Quitting>().0.load(Ordering::SeqCst) {
        return;
    }
    let store = app.state::<crate::settings::SettingsStore>();
    if !store.get().close_to_tray {
        quit(app);
        return;
    }
    api.prevent_close();
    log_err("hide", window.hide());
    sync_page_visibility(window);
    if !store.get().tray_hint_shown {
        store.update(|s| s.tray_hint_shown = true);
        show_tray_hint(app);
    }
}

/// The one-time Windows notification after the first hide to the tray.
fn show_tray_hint<R: Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_notification::NotificationExt;
    let result = app
        .notification()
        .builder()
        .title(app.package_info().name.clone())
        .body("Vault is still running. Find it in the tray; change this in Settings → Desktop app.")
        .show();
    if let Err(err) = result {
        eprintln!("[vault] could not show the tray notification: {err}");
    }
}

/// When the main window last lost focus. Clicking the tray icon takes focus
/// from the window before the click arrives, so "was it focused?" has to look
/// a moment back.
#[derive(Default)]
pub struct LastBlur(Mutex<Option<Instant>>);

const TRAY_CLICK_GRACE: Duration = Duration::from_millis(600);

/// Records focus changes of the main window (for `toggle_main_window`).
pub fn track_blur<R: Runtime>(window: &WebviewWindow<R>) {
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            *handle.state::<LastBlur>().0.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        }
    });
}

/// Whether the main window counts as in front for a tray click: visible, not
/// minimized, and focused now or until just before the click.
pub fn main_window_in_front<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) else { return false };
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return false;
    }
    if window.is_focused().unwrap_or(false) {
        return true;
    }
    let last = *app.state::<LastBlur>().0.lock().unwrap_or_else(|e| e.into_inner());
    last.is_some_and(|at| at.elapsed() < TRAY_CLICK_GRACE)
}

/// Tray left click: hide the main window if it is in front, else show it.
/// `in_front` is sampled when the button goes down.
pub fn toggle_main_window<R: Runtime>(app: &AppHandle<R>, in_front: bool) {
    if in_front {
        if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
            log_err("hide", window.hide());
        }
    } else {
        focus_main_window(app);
    }
}

/// Opens the Windows 11 snap-layout flyout for this window, which Windows only
/// shows by itself over a real caption button. The page calls this after the
/// pointer has rested on its maximize button (plan §6).
#[tauri::command]
pub fn window_snap_layouts<R: Runtime>(window: WebviewWindow<R>) {
    #[cfg(windows)]
    snap_layouts::open(&window);
    #[cfg(not(windows))]
    let _ = window;
}

/// Shows, un-minimizes and focuses the main window.
pub fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    app.state::<crate::updates::Schedule>().window_shown();
    if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        sync_page_visibility(&window);
        let _ = window.set_focus();
    }
}

/// The page's last reported visibility, so WebView2 is only told on a change.
static PAGE_VISIBLE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(UNKNOWN);
const UNKNOWN: u8 = 2;

/// Tells WebView2 whether the main window is in front of the user. It does not
/// notice by itself: hidden in the tray or minimized, the page would still
/// report `visible`, so the editor would never step out of presence
/// (docs/28_COLLAB_HARDENING_PLAN.md §2.3) and the page's timers would keep
/// running at full rate. Hidden also lets WebView2 stop rendering.
pub fn sync_page_visibility<R: Runtime>(window: &WebviewWindow<R>) {
    let visible = window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false);
    if PAGE_VISIBLE.swap(u8::from(visible), Ordering::Relaxed) == u8::from(visible) {
        return;
    }
    #[cfg(windows)]
    {
        let result = window.with_webview(move |webview| {
            // SAFETY: a WebView2 call on the UI thread, where `with_webview` runs this.
            if let Err(err) = unsafe { webview.controller().SetIsVisible(visible) } {
                eprintln!("[vault] could not set the page's visibility: {err}");
            }
        });
        if let Err(err) = result {
            eprintln!("[vault] could not reach the main webview: {err}");
        }
    }
}

/// Paints the strip of a maximized window outside its page (see
/// `subclass`) in the page's background, `#rrggbb`. The page sends it on load
/// and whenever its theme changes.
#[tauri::command]
pub fn window_set_frame_color<R: Runtime>(window: WebviewWindow<R>, color: String) {
    let Some(rgb) = parse_hex_color(&color) else { return };
    #[cfg(windows)]
    subclass::set_frame_color(&window, rgb);
    #[cfg(not(windows))]
    let _ = (window, rgb);
}

/// `#rrggbb` → `(r, g, b)`.
pub fn parse_hex_color(value: &str) -> Option<(u8, u8, u8)> {
    let hex = value.strip_prefix('#')?;
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some((channel(0)?, channel(2)?, channel(4)?))
}

fn log_err(what: &str, result: tauri::Result<()>) {
    if let Err(err) = result {
        eprintln!("[vault] window {what} failed: {err}");
    }
}

/// Two fixes for the undecorated main window, in one window subclass.
///
/// **Alt tap.** A lone Alt press-and-release that the page does not
/// `preventDefault` reaches the window as `WM_SYSCOMMAND` / `SC_KEYMENU` with
/// `lParam == 0`, and Windows enters keyboard menu mode for a menu the window
/// does not have: nothing visible happens, but the next keystroke is swallowed
/// and the webview gets no pointer input until a key ends the mode. Browsers
/// ignore that message; so does this subclass. Alt+Space (`lParam == ' '`)
/// still opens the system menu, and Alt+F4 and Alt+<key> chords are unaffected.
///
/// **Stale drag.** `data-tauri-drag-region` starts a drag by posting
/// `WM_NCLBUTTONDOWN(HTCAPTION)` and setting tao's `dragging` flag, which only
/// `WM_EXITSIZEMOVE` clears. If the button is already up when the message
/// arrives (a quick tap, a touch or pen tap, whose compatibility `mousedown`
/// comes at tap end), Windows never enters the move loop, the flag stays set,
/// and every later drag of the window is silently ignored. Such a message is
/// dropped here and `WM_EXITSIZEMOVE` is passed down instead, so tao resets.
///
/// **White line under a maximized window.** With the taskbar set to auto-hide,
/// tao ends a maximized undecorated window's client area 1px short of the
/// screen edge where the taskbar hides, so the taskbar can still be revealed.
/// That 1px is non-client area, and Windows paints it with the light frame
/// colour (a white line along the bottom, seen after the window is shown or
/// restored). While maximized, this subclass paints the non-client area itself
/// in the page's background (`window_set_frame_color`) and keeps
/// `WM_NCACTIVATE` from repainting it.
#[cfg(windows)]
pub mod subclass {
    use std::sync::atomic::{AtomicU32, Ordering};

    use tauri::{Runtime, WebviewWindow};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        ClientToScreen, CreateSolidBrush, DeleteObject, ExcludeClipRect, FillRect, GetWindowDC, RedrawWindow,
        ReleaseDC, RDW_FRAME, RDW_INVALIDATE,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetSystemMetrics, GetWindowRect, IsZoomed, HTCAPTION, SC_KEYMENU, SM_SWAPBUTTON,
        WM_EXITSIZEMOVE, WM_NCACTIVATE, WM_NCLBUTTONDOWN, WM_NCPAINT, WM_SYSCOMMAND,
    };

    const SUBCLASS_ID: usize = 0x5641_554c; // "VAUL"

    /// The page's background as a COLORREF (0x00BBGGRR); the splash's until
    /// the page reports its own.
    static FRAME_COLOR: AtomicU32 = AtomicU32::new(colorref(0x0d, 0x0d, 0x0d));

    const fn colorref(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    pub fn set_frame_color<R: Runtime>(window: &WebviewWindow<R>, (r, g, b): (u8, u8, u8)) {
        let next = colorref(r, g, b);
        if FRAME_COLOR.swap(next, Ordering::Relaxed) == next {
            return;
        }
        let Ok(hwnd) = window.hwnd() else { return };
        // SAFETY: asks Windows to repaint our own window's frame.
        unsafe { RedrawWindow(hwnd.0, std::ptr::null(), std::ptr::null_mut(), RDW_FRAME | RDW_INVALIDATE) };
    }

    /// Fills everything outside the client area (the 1px strip) with the frame colour.
    ///
    /// SAFETY: `hwnd` is a live window owned by this thread.
    unsafe fn paint_frame(hwnd: HWND) {
        let mut window = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut client = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut origin = POINT { x: 0, y: 0 };
        if GetWindowRect(hwnd, &mut window) == 0
            || GetClientRect(hwnd, &mut client) == 0
            || ClientToScreen(hwnd, &mut origin) == 0
        {
            return;
        }
        let dc = GetWindowDC(hwnd);
        if dc.is_null() {
            return;
        }
        // Window-DC coordinates start at the window's top-left corner.
        let left = origin.x - window.left;
        let top = origin.y - window.top;
        ExcludeClipRect(dc, left, top, left + client.right, top + client.bottom);
        let whole = RECT { left: 0, top: 0, right: window.right - window.left, bottom: window.bottom - window.top };
        let brush = CreateSolidBrush(FRAME_COLOR.load(Ordering::Relaxed));
        if !brush.is_null() {
            FillRect(dc, &whole, brush);
            DeleteObject(brush);
        }
        ReleaseDC(hwnd, dc);
    }

    /// True for the message a lone Alt tap produces (not Alt+Space or a mnemonic).
    pub fn is_alt_tap_menu(msg: u32, wparam: usize, lparam: isize) -> bool {
        msg == WM_SYSCOMMAND && (wparam & 0xFFF0) == SC_KEYMENU as usize && lparam == 0
    }

    /// True for a caption drag request that arrives after the button was released.
    pub fn is_stale_caption_drag(msg: u32, wparam: usize, primary_button_down: bool) -> bool {
        msg == WM_NCLBUTTONDOWN && wparam == HTCAPTION as usize && !primary_button_down
    }

    pub fn install<R: Runtime>(window: &WebviewWindow<R>) {
        let Ok(hwnd) = window.hwnd() else { return };
        // SAFETY: subclassing our own top-level window on the thread that owns
        // it (setup runs on the main thread); the procedure holds no state.
        let ok = unsafe { SetWindowSubclass(hwnd.0, Some(subclass_proc), SUBCLASS_ID, 0) };
        if ok == 0 {
            eprintln!("[vault] could not subclass the {} window", window.label());
        }
    }

    /// The logical primary button. `GetAsyncKeyState` reads physical buttons,
    /// so a left-handed (swapped) mouse means the right one.
    fn primary_button_down() -> bool {
        // SAFETY: plain Win32 queries without pointers.
        unsafe {
            let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
            GetAsyncKeyState(vk.into()) < 0
        }
    }

    unsafe extern "system" fn subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if is_alt_tap_menu(msg, wparam, lparam) {
            return 0;
        }
        if msg == WM_NCLBUTTONDOWN && is_stale_caption_drag(msg, wparam, primary_button_down()) {
            DefSubclassProc(hwnd, WM_EXITSIZEMOVE, 0, 0);
            return 0;
        }
        if (msg == WM_NCPAINT || msg == WM_NCACTIVATE) && IsZoomed(hwnd) != 0 {
            if msg == WM_NCACTIVATE {
                // lParam -1: update the activation state without repainting the frame.
                let result = DefSubclassProc(hwnd, msg, wparam, -1);
                paint_frame(hwnd);
                return result;
            }
            paint_frame(hwnd);
            return 0;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows_sys::Win32::UI::WindowsAndMessaging::{HTLEFT, SC_CLOSE, WM_SYSKEYUP};

        #[test]
        fn only_the_bare_alt_tap_is_ignored() {
            let keymenu = SC_KEYMENU as usize;
            assert!(is_alt_tap_menu(WM_SYSCOMMAND, keymenu, 0));
            // The low four bits of wParam are used by the system.
            assert!(is_alt_tap_menu(WM_SYSCOMMAND, keymenu | 0x3, 0));
            // Alt+Space opens the system menu; Alt+<letter> is a mnemonic.
            assert!(!is_alt_tap_menu(WM_SYSCOMMAND, keymenu, ' ' as isize));
            assert!(!is_alt_tap_menu(WM_SYSCOMMAND, keymenu, 'f' as isize));
            assert!(!is_alt_tap_menu(WM_SYSCOMMAND, SC_CLOSE as usize, 0));
            assert!(!is_alt_tap_menu(WM_SYSKEYUP, keymenu, 0));
        }

        #[test]
        fn only_a_caption_drag_without_the_button_is_stale() {
            let caption = HTCAPTION as usize;
            assert!(is_stale_caption_drag(WM_NCLBUTTONDOWN, caption, false));
            assert!(!is_stale_caption_drag(WM_NCLBUTTONDOWN, caption, true));
            // Edge resizes (and anything else) pass through.
            assert!(!is_stale_caption_drag(WM_NCLBUTTONDOWN, HTLEFT as usize, false));
            assert!(!is_stale_caption_drag(WM_SYSCOMMAND, caption, false));
        }
    }
}

#[cfg(windows)]
mod snap_layouts {
    use std::mem::size_of;

    use tauri::{Runtime, WebviewWindow};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_Z,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    /// Sends Win+Z, the system shortcut for the snap-layout flyout of the
    /// foreground window. Does nothing unless our window is the foreground
    /// window and no modifier is held (a held key would change the chord).
    pub fn open<R: Runtime>(window: &WebviewWindow<R>) {
        let Ok(hwnd) = window.hwnd() else { return };
        // SAFETY: plain Win32 calls with no pointers except the INPUT array,
        // which outlives the SendInput call.
        unsafe {
            if !std::ptr::eq(GetForegroundWindow(), hwnd.0) {
                debug_log("snap layouts: skipped, not the foreground window");
                return;
            }
            let held = [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
                .into_iter()
                .any(|vk| GetAsyncKeyState(vk.into()) < 0);
            if held {
                debug_log("snap layouts: skipped, a modifier is held");
                return;
            }
            let inputs = [key(VK_LWIN, false), key(VK_Z, false), key(VK_Z, true), key(VK_LWIN, true)];
            let sent = SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32);
            debug_log(&format!("snap layouts: sent Win+Z ({sent}/4 inputs)"));
            if sent as usize != inputs.len() {
                // Never leave the Windows key logically down.
                let release = [key(VK_Z, true), key(VK_LWIN, true)];
                SendInput(release.len() as u32, release.as_ptr(), size_of::<INPUT>() as i32);
            }
        }
    }

    fn debug_log(_message: &str) {
        #[cfg(debug_assertions)]
        eprintln!("[vault] {_message}");
    }

    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_is_camel_case() {
        let state = WindowState {
            maximized: true,
            focused: false,
            fullscreen: false,
        };
        assert_eq!(
            serde_json_string(&state),
            r#"{"maximized":true,"focused":false,"fullscreen":false}"#
        );
    }

    #[test]
    fn frame_colors_are_hex_rgb() {
        assert_eq!(parse_hex_color("#0d0d0d"), Some((13, 13, 13)));
        assert_eq!(parse_hex_color("#FFfF00"), Some((255, 255, 0)));
        for bad in ["0d0d0d", "#0d0d0", "#0d0d0d0d", "#gg0000", "", "#", "#0d0d0é"] {
            assert_eq!(parse_hex_color(bad), None, "{bad}");
        }
    }

    fn serde_json_string<T: Serialize>(value: &T) -> String {
        serde_json::to_string(value).unwrap()
    }

    #[test]
    fn tracker_reports_only_changes() {
        let tracker = StateTracker::default();
        let a = WindowState::default();
        let b = WindowState {
            focused: true,
            ..a
        };
        assert!(tracker.update(a), "first state is a change");
        assert!(!tracker.update(a));
        assert!(tracker.update(b));
        assert!(!tracker.update(b));
        assert!(tracker.update(a));
    }
}
