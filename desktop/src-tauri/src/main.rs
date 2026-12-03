// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod accelerator;
mod auth;
mod capability;
mod capture;
mod commands;
mod config;
mod downloads;
mod navigation;
mod settings;
mod shortcut;
mod startup;
mod tray;
mod unreachable;
mod updates;
mod user_agent;
mod window_controls;

use navigation::{Decision, Guard};
use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

pub const MAIN_WINDOW: &str = "main";
/// What the window-state plugin saves for the main window (also saved by hand
/// before an update installer ends the process).
pub const WINDOW_STATE_FLAGS: StateFlags = StateFlags::SIZE.union(StateFlags::POSITION).union(StateFlags::MAXIMIZED);

/// Debug builds' identity (`tauri.dev.conf.json`): its own single-instance
/// lock, WebView2 profile, window-state file and deep-link scheme, so a debug
/// build runs next to the installed release app without touching it.
pub const DEV_IDENTIFIER: &str = "com.ems-place.vault.dev";
#[cfg(debug_assertions)]
const DEV_PRODUCT_NAME: &str = "Vault Dev";

/// The server this run loads, resolved once at startup (see `config.rs`).
pub struct Target(pub Url);

fn main() {
    let target = config::target_url();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    {
        ensure_dev_identity(&mut context);
        allow_debug_target_in_splash_csp(&mut context, &target);
    }

    tauri::Builder::default()
        // Registered first so a second launch exits before doing any other work.
        // It forwards its arguments here; a sign-in deep link is one of them.
        // (The single-instance `deep-link` feature is deliberately off: it would
        // broadcast the link, code included, as an event any page listener sees.)
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            auth::handle_second_instance(app, &argv)
        }))
        .plugin(
            // Not VISIBLE or DECORATIONS: visibility belongs to the app (tray)
            // and a saved `decorated: true` would bring the native title bar
            // back. The capture popup is placed on every show instead.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(WINDOW_STATE_FLAGS)
                .with_denylist(&[capture::CAPTURE_WINDOW])
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        // Used from Rust only (the tray hint). Remote content is granted none
        // of these plugins' commands.
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(startup::HIDDEN_ARG)
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Target(target.clone()))
        .manage(auth::SignIn::default())
        .manage(window_controls::StateTracker::default())
        .manage(window_controls::Quitting::default())
        .manage(window_controls::LastBlur::default())
        .manage(capture::CaptureState::default())
        .manage(shortcut::Registered::default())
        .manage(downloads::Downloads::default())
        .manage(updates::PendingUpdate::default())
        .manage(updates::ReadyUpdate::default())
        .manage(updates::Schedule::default())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            auth::sign_in_start,
            window_controls::window_minimize,
            window_controls::window_toggle_maximize,
            window_controls::window_close,
            window_controls::window_snap_layouts,
            window_controls::window_state,
            window_controls::window_set_frame_color,
            settings::settings_get,
            settings::settings_set,
            capture::capture_hide,
            capture::capture_done,
            capture::capture_open_main,
            downloads::download_reveal,
            updates::update_check,
            updates::update_install,
        ])
        .setup(move |app| {
            let handle = app.handle();
            app.manage(settings::SettingsStore::load(settings::settings_path(handle)));
            register_scheme(handle);
            #[cfg(debug_assertions)]
            grant_debug_target(app, &target)?;
            startup::refresh(handle);
            let hidden = startup::start_hidden(handle);
            create_main_window(handle, target, hidden)?;
            if let Err(err) = tray::create(handle) {
                // Without a tray a hidden window could never come back.
                eprintln!("[vault] could not create the tray icon: {err}");
                handle.state::<settings::SettingsStore>().update(|s| s.close_to_tray = false);
                window_controls::focus_main_window(handle);
            }
            shortcut::apply(handle);
            capture::preload(handle);
            #[cfg(not(debug_assertions))]
            updates::run_in_background(handle);
            Ok(())
        })
        .run(context)
        .expect("error while running Vault");
}

/// Points the deep-link scheme at this exe (per user, HKCU), so sign-in works
/// when the exe is run without the installer too. The installer declares the
/// same scheme (`plugins.deep-link` in the config).
fn register_scheme<R: Runtime>(app: &AppHandle<R>) {
    let deep_link = app.deep_link();
    let result = match deep_link.is_registered(auth::SCHEME) {
        Ok(true) => Ok(()),
        _ => deep_link.register(auth::SCHEME),
    };
    if let Err(err) = result {
        eprintln!("[vault] could not register the {}:// scheme: {err}", auth::SCHEME);
    }
}

/// What every shell window gets (main and capture): the `data-desktop`
/// marker (which also sends a server error page Vault didn't render to
/// `error_page`, a page in `splash/`), the navigation guard (only the target origin and the splash load
/// in the app; other web links go to the system browser, anything else is
/// dropped), no second windows, and native downloads.
pub(crate) fn shell_hooks<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    app: &AppHandle<R>,
    target: Url,
    error_page: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    let version = app.package_info().version.to_string();
    let downloads_origin = target.origin();
    let guard = Guard::new(target);
    let nav_app = app.clone();
    let popup_app = app.clone();
    builder
        .initialization_script(
            include_str!("desktop_marker.js")
                .replace("__VAULT_DESKTOP_VERSION__", &version)
                .replace("__VAULT_LOCAL_ORIGIN__", navigation::LOCAL_ORIGIN)
                .replace("__VAULT_ERROR_PAGE__", error_page),
        )
        .on_navigation(move |url| match guard.decide(url) {
            Decision::Allow => true,
            Decision::OpenExternally => {
                open_externally(&nav_app, url);
                false
            }
            Decision::Block => false,
        })
        // window.open and target="_blank" never get another app window (plan D7).
        .on_new_window(move |url, _features| {
            open_externally(&popup_app, &url);
            NewWindowResponse::Deny
        })
        .on_download(downloads::handle)
        // The site's bulk download is a run of plain downloads; without this
        // WebView2 stops after the first and asks "Download multiple files?".
        // Only for the Vault origin; every other permission keeps WebView2's
        // default handling.
        .on_permission_request(move |webview, kind| {
            let on_target = webview.url().is_ok_and(|url| url.origin() == downloads_origin);
            if kind == PermissionKind::AutomaticDownloads && on_target {
                PermissionResponse::Allow
            } else {
                PermissionResponse::Default
            }
        })
}

/// Builds the main window from its `tauri.conf.json` entry (`create: false`
/// there, because the navigation hooks can only be attached in code).
fn create_main_window<R: Runtime>(app: &AppHandle<R>, target: Url, hidden: bool) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .expect("tauri.conf.json defines the main window")
        .clone();
    let version = app.package_info().version.to_string();

    let builder = WebviewWindowBuilder::from_config(app, &config)?
        // The taskbar and Alt+Tab name: "Vault", or "Vault Dev" for debug builds.
        .title(app.package_info().name.clone());
    let window = shell_hooks(builder, app, target.clone(), "index.html").build()?;

    #[cfg(windows)]
    {
        user_agent::apply(&window, &version)?;
        window_controls::subclass::install(&window);
        unreachable::install(&window, target);
    }
    #[cfg(not(windows))]
    let _ = target;
    window_controls::track_state(&window);
    window_controls::track_blur(&window);
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            window_controls::handle_close_request(&handle, api);
        }
    });

    // The window starts hidden so the window-state plugin can restore its
    // geometry (during `build`) before anything is on screen. A login launch
    // (`--hidden`) leaves it in the tray.
    if !hidden {
        window.show()?;
        window.set_focus()?;
    }
    // A login launch stays in the tray: tell the page it is not on screen.
    window_controls::sync_page_visibility(&window);
    Ok(())
}

fn open_externally<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if !navigation::is_web_url(url) {
        return;
    }
    eprintln!("[vault] opening in the system browser: {url}");
    if let Err(err) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("[vault] could not open {url}: {err}");
    }
}

/// Debug builds only: `npm run dev` / `build:debug` pass `tauri.dev.conf.json`,
/// which sets the dev identity. A debug build made without it (plain `cargo
/// build`, `tauri dev` without `--config`) would share the release app's
/// single-instance lock, WebView2 profile and window-state file; switch it to
/// the dev identity instead.
#[cfg(debug_assertions)]
fn ensure_dev_identity<R: Runtime>(context: &mut tauri::Context<R>) {
    if context.config().identifier == DEV_IDENTIFIER {
        return;
    }
    eprintln!("[vault] debug build without tauri.dev.conf.json; using the dev identity {DEV_IDENTIFIER}");
    context.config_mut().identifier = DEV_IDENTIFIER.to_owned();
    context.config_mut().product_name = Some(DEV_PRODUCT_NAME.to_owned());
    context.package_info_mut().name = DEV_PRODUCT_NAME.to_owned();
}

/// Debug builds only: gives the dev server (or a `VAULT_DESKTOP_URL` override)
/// the same grants production has in `capabilities/main.json` and
/// `capabilities/capture.json`, each for its own window. Done at runtime
/// so the grant does not exist in a release binary at all.
#[cfg(debug_assertions)]
fn grant_debug_target<R: Runtime, M: Manager<R>>(manager: &M, target: &Url) -> tauri::Result<()> {
    let production = Url::parse(config::PRODUCTION_URL).expect("production URL is valid");
    if target.origin() == production.origin() {
        return Ok(());
    }
    let remote = format!("{}/*", target.origin().ascii_serialization());
    let grant = |id: &str, window: &str, permissions: &[&str]| {
        permissions.iter().fold(
            tauri::ipc::CapabilityBuilder::new(id)
                .remote(remote.clone())
                .local(false)
                .window(window),
            |builder, permission| builder.permission(*permission),
        )
    };
    manager.add_capability(grant("debug-target", MAIN_WINDOW, capability::REMOTE_PERMISSIONS))?;
    manager.add_capability(grant(
        "debug-target-capture",
        capture::CAPTURE_WINDOW,
        capability::CAPTURE_PERMISSIONS,
    ))
}

/// Debug builds only: the splash's CSP (`tauri.conf.json`) lets it reach
/// production; add the debug target so its health check is not blocked.
#[cfg(debug_assertions)]
fn allow_debug_target_in_splash_csp<R: Runtime>(context: &mut tauri::Context<R>, target: &Url) {
    use std::collections::HashMap;
    use tauri::utils::config::{Csp, CspDirectiveSources};

    let security = &mut context.config_mut().app.security;
    if let Some(csp) = security.csp.take() {
        let mut directives: HashMap<String, CspDirectiveSources> = csp.into();
        let connect = directives.entry("connect-src".into()).or_default();
        let origin = target.origin().ascii_serialization();
        if !connect.contains(&origin) {
            connect.push(origin);
        }
        security.csp = Some(Csp::DirectiveMap(directives));
    }
}
