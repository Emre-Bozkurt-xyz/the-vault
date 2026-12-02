//! The tray icon (plan §8, D5): tooltip "Vault" ("Vault Dev" for debug
//! builds), left click toggles the main
//! window, and a menu with Open Vault, Quick capture, a Launch at login
//! checkbox and Quit Vault.

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

const ID_OPEN: &str = "open";
const ID_CAPTURE: &str = "capture";
const ID_LOGIN: &str = "launch-at-login";
const ID_QUIT: &str = "quit";

/// The coloured app tile, visible on light and dark taskbars alike.
const ICON: &[u8] = include_bytes!("../icons/32x32.png");

/// The Launch at login checkbox, kept to mirror changes made from Settings.
pub struct TrayMenu<R: Runtime> {
    launch_at_login: CheckMenuItem<R>,
}

/// Whether the main window was in front when the left button went down.
#[derive(Default)]
struct PressState(std::sync::Mutex<bool>);

pub fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let launch_now = crate::startup::launch_at_login_now(app).unwrap_or(false);
    let open = MenuItem::with_id(app, ID_OPEN, "Open Vault", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, ID_CAPTURE, "Quick capture", true, None::<&str>)?;
    let launch_at_login = CheckMenuItem::with_id(app, ID_LOGIN, "Launch at login", true, launch_now, None::<&str>)?;
    let quit = MenuItem::with_id(app, ID_QUIT, "Quit Vault", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&open, &capture, &launch_at_login, &PredefinedMenuItem::separator(app)?, &quit],
    )?;
    app.manage(TrayMenu {
        launch_at_login: launch_at_login.clone(),
    });
    app.manage(PressState::default());

    TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(ICON)?)
        // "Vault"; "Vault Dev" for debug builds, so the two can be told apart.
        .tooltip(app.package_info().name.clone())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            ID_OPEN => crate::window_controls::focus_main_window(app),
            ID_CAPTURE => crate::capture::open(app),
            ID_LOGIN => toggle_launch_at_login(app),
            ID_QUIT => crate::window_controls::quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state,
                ..
            } = event
            else {
                return;
            };
            let app = tray.app_handle();
            let press = app.state::<PressState>();
            let mut in_front = press.0.lock().unwrap_or_else(|e| e.into_inner());
            match button_state {
                MouseButtonState::Down => *in_front = crate::window_controls::main_window_in_front(app),
                MouseButtonState::Up => crate::window_controls::toggle_main_window(app, *in_front),
            }
        })
        .build(app)?;
    Ok(())
}

/// The checkbox was clicked (muda has already flipped its check mark): flip
/// the real setting, show the real result, and tell the page.
fn toggle_launch_at_login<R: Runtime>(app: &AppHandle<R>) {
    let enable = !crate::startup::launch_at_login_now(app).unwrap_or(false);
    if let Err(err) = crate::startup::set_launch_at_login(app, enable) {
        eprintln!("[vault] tray: {err}");
    }
    let now = crate::startup::launch_at_login_now(app).unwrap_or(false);
    sync_launch_at_login(app, now);
    crate::settings::emit_changed(app);
}

/// Puts the checkbox in line with the real state.
pub fn sync_launch_at_login<R: Runtime>(app: &AppHandle<R>, enabled: bool) {
    if let Some(menu) = app.try_state::<TrayMenu<R>>() {
        let _ = menu.launch_at_login.set_checked(enabled);
    }
}
