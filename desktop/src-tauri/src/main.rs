// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod capability;
mod commands;
mod config;
mod navigation;
mod user_agent;
mod window_controls;

use navigation::{Decision, Guard};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Runtime, Url, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

pub const MAIN_WINDOW: &str = "main";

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
            // Not VISIBLE or DECORATIONS: visibility belongs to the app (tray,
            // slice 4) and a saved `decorated: true` would bring the native
            // title bar back.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Target(target.clone()))
        .manage(auth::SignIn::default())
        .manage(window_controls::StateTracker::default())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            auth::sign_in_start,
            window_controls::window_minimize,
            window_controls::window_toggle_maximize,
            window_controls::window_close,
            window_controls::window_snap_layouts,
            window_controls::window_state,
        ])
        .setup(move |app| {
            register_scheme(app.handle());
            #[cfg(debug_assertions)]
            grant_debug_target(app, &target)?;
            create_main_window(app.handle(), target)?;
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

/// Builds the main window from its `tauri.conf.json` entry (`create: false`
/// there, because the navigation hooks can only be attached in code).
fn create_main_window<R: Runtime>(app: &AppHandle<R>, target: Url) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .expect("tauri.conf.json defines the main window")
        .clone();
    let version = app.package_info().version.to_string();
    let guard = Guard::new(target);
    let nav_app = app.clone();
    let popup_app = app.clone();

    let window = WebviewWindowBuilder::from_config(app, &config)?
        // The taskbar and Alt+Tab name: "Vault", or "Vault Dev" for debug builds.
        .title(app.package_info().name.clone())
        .initialization_script(
            include_str!("desktop_marker.js").replace("__VAULT_DESKTOP_VERSION__", &version),
        )
        .on_navigation(move |url| match guard.decide(url) {
            Decision::Allow => true,
            Decision::OpenExternally => {
                open_externally(&nav_app, url);
                false
            }
            Decision::Block => false,
        })
        // window.open and target="_blank" never get a second app window (plan D7).
        .on_new_window(move |url, _features| {
            open_externally(&popup_app, &url);
            NewWindowResponse::Deny
        })
        .build()?;

    #[cfg(windows)]
    {
        user_agent::apply(&window, &version)?;
        window_controls::subclass::install(&window);
    }
    window_controls::track_state(&window);

    // The window starts hidden so the window-state plugin can restore its
    // geometry (during `build`) before anything is on screen.
    window.show()?;
    window.set_focus()?;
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
/// the same grant production has in `capabilities/main.json`. Done at runtime
/// so the grant does not exist in a release binary at all.
#[cfg(debug_assertions)]
fn grant_debug_target<R: Runtime, M: Manager<R>>(manager: &M, target: &Url) -> tauri::Result<()> {
    let production = Url::parse(config::PRODUCTION_URL).expect("production URL is valid");
    if target.origin() == production.origin() {
        return Ok(());
    }
    let capability = capability::REMOTE_PERMISSIONS.iter().fold(
        tauri::ipc::CapabilityBuilder::new("debug-target")
            .remote(format!("{}/*", target.origin().ascii_serialization()))
            .local(false)
            .window(MAIN_WINDOW),
        |builder, permission| builder.permission(*permission),
    );
    manager.add_capability(capability)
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
