//! The quick-capture popup (plan §9, D10): a small frameless always-on-top
//! window (label `capture`) on `{target}/desktop/capture`, shown by the global
//! hotkey or the tray. It is created hidden a few seconds after startup (or on
//! first use, if that comes sooner) and then only shown and hidden, so it opens
//! instantly with the page already loaded.
//!
//! It hides on `capture_hide` (the page's Esc), `capture_done` (after a save;
//! also tells the main window `capture-saved`), `capture_open_main`, a second
//! press of the hotkey, and losing focus. When the page is not the working
//! capture page (server unreachable, an error status), Esc is handled natively
//! and the next show reloads it; an unreachable server shows a local
//! "can't be reached" page instead of the webview's error page.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{
    AppHandle, Emitter, EventTarget, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Runtime, Url,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use crate::Target;

pub const CAPTURE_WINDOW: &str = "capture";
pub const SHOWN_EVENT: &str = "capture-shown";
pub const SAVED_EVENT: &str = "capture-saved";
pub const PATH: &str = "/desktop/capture";
/// Shown in the popup when the server cannot be reached (from `splash/`).
pub const OFFLINE_PAGE: &str = "capture-offline.html";

/// Logical size of the popup.
pub const WIDTH: f64 = 680.0;
pub const HEIGHT: f64 = 180.0;
/// Top edge as a fraction of the monitor's work area height.
const TOP_FRACTION: f64 = 0.22;
/// How long after startup the hidden popup is created.
const PRELOAD_DELAY: Duration = Duration::from_secs(4);

// ---------------------------------------------------------------------------
// Pure parts (unit-tested)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Where the popup goes on a monitor, in physical pixels: centred
/// horizontally in the work area, its top 22% of the way down, sized for the
/// monitor's scale factor, kept inside the work area.
pub fn place(work: Rect, scale: f64) -> Rect {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let width = ((WIDTH * scale).round() as u32).min(work.width);
    let height = ((HEIGHT * scale).round() as u32).min(work.height);
    let x = work.x + ((work.width - width) / 2) as i32;
    let top = (f64::from(work.height) * TOP_FRACTION).round() as u32;
    let y = work.y + top.min(work.height - height) as i32;
    Rect { x, y, width, height }
}

/// `{target}/desktop/capture`
pub fn capture_url(target: &Url) -> Url {
    target.join(PATH).expect("static path joins")
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

#[derive(Default)]
pub struct CaptureState {
    creating: AtomicBool,
    /// The capture page from the target origin has loaded (HTTP 2xx), so the
    /// page handles Esc and hears `capture-shown`.
    loaded: AtomicBool,
    /// Reload on the next show: the last load failed (unreachable, an error
    /// status), or the user went to the main window from the popup.
    failed: AtomicBool,
}

/// The hotkey: show the popup, or hide it if it is showing.
pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    match app.get_webview_window(CAPTURE_WINDOW) {
        Some(window) if window.is_visible().unwrap_or(false) => hide(&window),
        Some(window) => show(app, &window),
        None => create_then(app, true),
    }
}

/// The tray's Quick capture: always show.
pub fn open<R: Runtime>(app: &AppHandle<R>) {
    match app.get_webview_window(CAPTURE_WINDOW) {
        Some(window) => show(app, &window),
        None => create_then(app, true),
    }
}

/// Creates the hidden popup a few seconds after startup so the first use is instant.
pub fn preload<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PRELOAD_DELAY);
        if app.get_webview_window(CAPTURE_WINDOW).is_none() {
            create_then(&app, false);
        }
    });
}

/// Builds the window on a thread of its own: on Windows, creating a webview
/// from the main thread inside an event handler deadlocks.
fn create_then<R: Runtime>(app: &AppHandle<R>, show_after: bool) {
    let state = app.state::<CaptureState>();
    if state.creating.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let result = create(&app);
        app.state::<CaptureState>().creating.store(false, Ordering::SeqCst);
        match result {
            Ok(window) if show_after => show(&app, &window),
            Ok(_) => {}
            Err(err) => eprintln!("[vault] could not create the capture window: {err}"),
        }
    });
}

fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        return Ok(window);
    }
    let target = app.state::<Target>().0.clone();
    let url = capture_url(&target);
    let mut builder = WebviewWindowBuilder::new(app, CAPTURE_WINDOW, WebviewUrl::External(url))
        .title(format!("{} quick capture", app.package_info().name))
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .minimizable(false)
        .maximizable(false)
        .closable(false)
        .visible(false)
        .focused(false)
        // Let the page receive HTML5 file drops (Tauri's native handler
        // would swallow them on Windows).
        .disable_drag_drop_handler()
        .background_color(tauri::window::Color(0x0d, 0x0d, 0x0d, 0xff));

    // The same User-Agent as the main webview (with the VaultDesktop suffix),
    // set before the first request: this window loads the site directly.
    #[cfg(windows)]
    if let Some(ua) = app
        .get_webview_window(crate::MAIN_WINDOW)
        .and_then(|main| crate::user_agent::read(&main))
    {
        builder = builder.user_agent(&ua);
    }

    builder = crate::shell_hooks(builder, app, target, OFFLINE_PAGE);
    let window = builder.build()?;

    #[cfg(windows)]
    {
        // SetWindowSubclass only works on the window's own (main) thread.
        let subclassed = window.clone();
        let _ = app.run_on_main_thread(move || crate::window_controls::subclass::install(&subclassed));
        hooks::install(&window, app.state::<Target>().0.clone());
    }

    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            hide_if_blurred(&handle);
        }
    });
    Ok(window)
}

fn is_loaded<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<CaptureState>().loaded.load(Ordering::SeqCst)
}

/// Records how the last load of the popup ended (see `hooks`). When the
/// capture page has just loaded while the popup is showing (the first use, or
/// a retry), the page hears `capture-shown` now that it can.
#[cfg_attr(not(windows), allow(dead_code))]
fn set_loaded<R: Runtime>(app: &AppHandle<R>, loaded: bool) {
    let state = app.state::<CaptureState>();
    let was_loaded = state.loaded.swap(loaded, Ordering::SeqCst);
    state.failed.store(!loaded, Ordering::SeqCst);
    if loaded && !was_loaded {
        if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
            if window.is_visible().unwrap_or(false) {
                emit_shown(&window);
            }
        }
    }
}

fn show<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    position(app, window);
    let state = app.state::<CaptureState>();
    if state.failed.swap(false, Ordering::SeqCst) {
        // The last load failed, or the page asked for a fresh start: load it
        // again. `capture-shown` follows the load.
        state.loaded.store(false, Ordering::SeqCst);
        let _ = window.navigate(capture_url(&app.state::<Target>().0));
    }
    let _ = window.show();
    let _ = window.set_focus();
    if is_loaded(app) {
        emit_shown(window);
    }
}

fn emit_shown<R: Runtime>(window: &WebviewWindow<R>) {
    let target = EventTarget::webview_window(CAPTURE_WINDOW);
    if let Err(err) = window.emit_to(target, SHOWN_EVENT, ()) {
        eprintln!("[vault] could not emit {SHOWN_EVENT}: {err}");
    }
}

pub fn hide<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.hide();
}

fn hide_capture<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        hide(&window);
    }
}

/// Centres the popup on the monitor that has the mouse cursor.
fn position<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.center();
        return;
    };
    let work = monitor.work_area();
    let rect = place(
        Rect {
            x: work.position.x,
            y: work.position.y,
            width: work.size.width,
            height: work.size.height,
        },
        monitor.scale_factor(),
    );
    // Move first so the window takes the target monitor's DPI, then size it,
    // then move again in case the DPI change nudged it.
    let at = PhysicalPosition::new(rect.x, rect.y);
    let _ = window.set_position(at);
    let _ = window.set_size(PhysicalSize::new(rect.width, rect.height));
    let _ = window.set_position(at);
    // Keep the logical size right if Windows rescaled after the move.
    if let Ok(scale) = window.scale_factor() {
        if (scale - monitor.scale_factor()).abs() > f64::EPSILON {
            let _ = window.set_size(LogicalSize::new(WIDTH, HEIGHT));
        }
    }
}

/// Focus left the popup. The webview taking focus inside it also reports a
/// blur, so check a moment later whether another window is now in front.
fn hide_if_blurred<R: Runtime>(window: &WebviewWindow<R>) {
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        if window.is_visible().unwrap_or(false) && !is_foreground(&window) {
            hide(&window);
        }
    });
}

#[cfg(windows)]
fn is_foreground<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    let Ok(hwnd) = window.hwnd() else { return false };
    // SAFETY: a plain Win32 query.
    std::ptr::eq(unsafe { GetForegroundWindow() }, hwnd.0)
}

#[cfg(not(windows))]
fn is_foreground<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    window.is_focused().unwrap_or(false)
}

#[tauri::command]
pub fn capture_hide<R: Runtime>(app: AppHandle<R>) {
    hide_capture(&app);
}

/// After a save: hide, and tell the main window (`capture-saved`) so it can refresh.
#[tauri::command]
pub fn capture_done<R: Runtime>(app: AppHandle<R>) {
    hide_capture(&app);
    let target = EventTarget::webview_window(crate::MAIN_WINDOW);
    if let Err(err) = app.emit_to(target, SAVED_EVENT, ()) {
        eprintln!("[vault] could not emit {SAVED_EVENT}: {err}");
    }
}

/// The popup's "Open Vault" (signed out, Tasks off): hide it and bring the
/// main window forward. Whatever the user does there (sign in, enable Tasks)
/// changes what the popup should show, so it is reloaded on its next show.
#[tauri::command]
pub fn capture_open_main<R: Runtime>(app: AppHandle<R>) {
    hide_capture(&app);
    app.state::<CaptureState>().failed.store(true, Ordering::SeqCst);
    crate::window_controls::focus_main_window(&app);
}

/// WebView2 hooks Tauri does not expose: knowing whether the capture page
/// itself loaded, and Esc when it did not.
#[cfg(windows)]
pub(crate) mod hooks {
    use tauri::{Manager, Runtime, Url, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2NavigationCompletedEventArgs2, COREWEBVIEW2_KEY_EVENT_KIND,
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_WEB_ERROR_STATUS,
        COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT, COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET, COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED, COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
        COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE, COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT,
        COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN,
    };
    use webview2_com::{AcceleratorKeyPressedEventHandler, NavigationCompletedEventHandler};
    use windows_core::{Interface, BOOL, PWSTR};

    use super::{hide, set_loaded, CAPTURE_WINDOW, OFFLINE_PAGE};

    const VK_ESCAPE: u32 = 0x1B;

    pub fn install<R: Runtime>(window: &WebviewWindow<R>, target: Url) {
        let app = window.app_handle().clone();
        let result = window.with_webview(move |webview| {
            // SAFETY: WebView2 COM calls on the UI thread (where `with_webview`
            // runs this); the handlers are owned by WebView2 once added.
            let result = (|| -> windows_core::Result<()> {
                unsafe {
                    let controller = webview.controller();
                    let core = controller.CoreWebView2()?;

                    let nav_app = app.clone();
                    let mut token = 0i64;
                    core.add_NavigationCompleted(
                        &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                            let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                            let mut success = BOOL::default();
                            args.IsSuccess(&mut success)?;
                            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                            args.WebErrorStatus(&mut status)?;
                            let mut http = 0i32;
                            if let Ok(args2) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                                args2.HttpStatusCode(&mut http)?;
                            }
                            let mut source = PWSTR::null();
                            sender.Source(&mut source)?;
                            let source = webview2_com::take_pwstr(source);
                            let on_target = Url::parse(&source).is_ok_and(|u| u.origin() == target.origin());
                            let outcome = outcome(success.as_bool(), status, http, on_target);
                            #[cfg(debug_assertions)]
                            eprintln!(
                                "[vault] capture page: success={} status={} http={http} on_target={on_target} -> {outcome:?}",
                                success.as_bool(),
                                status.0
                            );

                            match outcome {
                                Outcome::Loaded => set_loaded(&nav_app, true),
                                Outcome::Unchanged => {}
                                Outcome::Broken => set_loaded(&nav_app, false),
                                Outcome::Unreachable => {
                                    set_loaded(&nav_app, false);
                                    if !source.starts_with(crate::navigation::LOCAL_ORIGIN) {
                                        let offline = format!("{}/{OFFLINE_PAGE}", crate::navigation::LOCAL_ORIGIN);
                                        sender.Navigate(&windows_core::HSTRING::from(offline))?;
                                    }
                                }
                            }
                            Ok(())
                        })),
                        &mut token,
                    )?;

                    let key_app = app.clone();
                    controller.add_AcceleratorKeyPressed(
                        &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                            let Some(args) = args else { return Ok(()) };
                            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                            args.KeyEventKind(&mut kind)?;
                            let mut key = 0u32;
                            args.VirtualKey(&mut key)?;
                            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                                && key == VK_ESCAPE
                                && !super::is_loaded(&key_app)
                            {
                                if let Some(window) = key_app.get_webview_window(CAPTURE_WINDOW) {
                                    hide(&window);
                                }
                                args.SetHandled(true)?;
                            }
                            Ok(())
                        })),
                        &mut token,
                    )?;
                }
                Ok(())
            })();
            if let Err(err) = result {
                eprintln!("[vault] could not hook the capture webview: {err}");
            }
        });
        if let Err(err) = result {
            eprintln!("[vault] could not reach the capture webview: {err}");
        }
    }

    #[derive(Debug, PartialEq, Eq)]
    pub enum Outcome {
        /// The capture page from the target origin, HTTP 2xx.
        Loaded,
        /// A cancelled navigation (the guard sent a link to the browser) or one
        /// that turned into a download: the page did not change.
        Unchanged,
        /// Something else is showing (an error status, the offline page).
        Broken,
        /// The server could not be reached at all.
        Unreachable,
    }

    pub fn outcome(success: bool, status: COREWEBVIEW2_WEB_ERROR_STATUS, http: i32, on_target: bool) -> Outcome {
        if success {
            return if on_target && (200..300).contains(&http) {
                Outcome::Loaded
            } else if on_target && http == 0 {
                // Same-document navigations report no status.
                Outcome::Unchanged
            } else {
                Outcome::Broken
            };
        }
        if status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
            || status == COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED
        {
            return Outcome::Unchanged;
        }
        let unreachable = [
            COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT,
            COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED,
            COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE,
            COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT,
            COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
            COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET,
        ];
        // No HTTP response at all. WebView2 reports a refused connection as
        // UNKNOWN, so that counts too when it was the capture page that failed.
        if http == 0
            && (unreachable.contains(&status) || (on_target && status == COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN))
        {
            Outcome::Unreachable
        } else {
            Outcome::Broken
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn navigation_outcomes() {
            let unknown = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
            assert_eq!(outcome(true, unknown, 200, true), Outcome::Loaded);
            assert_eq!(outcome(true, unknown, 204, true), Outcome::Loaded);
            assert_eq!(outcome(true, unknown, 0, true), Outcome::Unchanged);
            assert_eq!(outcome(true, unknown, 200, false), Outcome::Broken, "the local offline page");
            assert_eq!(outcome(false, unknown, 404, true), Outcome::Broken);
            assert_eq!(outcome(false, unknown, 500, true), Outcome::Broken);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT, 0, true), Outcome::Unreachable);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT, 0, true), Outcome::Unreachable);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT, 0, false), Outcome::Unreachable);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN, 0, false), Outcome::Broken);
            // A refused connection (observed as UNKNOWN, no HTTP status).
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN, 0, true), Outcome::Unreachable);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED, 0, true), Outcome::Unchanged);
            assert_eq!(outcome(false, COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED, 0, true), Outcome::Unchanged);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect { x, y, width, height }
    }

    #[test]
    fn centred_and_22_percent_down_at_100_percent() {
        // 1920x1080 with a 48 px taskbar at the bottom.
        let r = place(work(0, 0, 1920, 1032), 1.0);
        assert_eq!(r, Rect { x: 620, y: 227, width: 680, height: 180 });
    }

    #[test]
    fn scaled_for_high_dpi() {
        // 2560x1600 at 150%.
        let r = place(work(0, 0, 2560, 1528), 1.5);
        assert_eq!((r.width, r.height), (1020, 270));
        assert_eq!(r.x, (2560 - 1020) / 2);
        assert_eq!(r.y, (1528.0f64 * 0.22).round() as i32);
    }

    #[test]
    fn on_a_secondary_monitor_with_negative_coordinates() {
        // A monitor to the left of and above the primary.
        let r = place(work(-1920, -200, 1920, 1080), 1.0);
        assert_eq!(r.x, -1920 + 620);
        assert_eq!(r.y, -200 + 238);
    }

    #[test]
    fn never_larger_than_the_work_area() {
        let r = place(work(0, 0, 600, 150), 2.0);
        assert_eq!(r, Rect { x: 0, y: 0, width: 600, height: 150 });
        let bad = place(work(0, 0, 1920, 1080), f64::NAN);
        assert_eq!((bad.width, bad.height), (680, 180));
    }

    #[test]
    fn url() {
        let target = Url::parse("http://localhost:3000/").unwrap();
        assert_eq!(capture_url(&target).as_str(), "http://localhost:3000/desktop/capture");
    }
}
