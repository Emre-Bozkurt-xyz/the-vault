// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod config;
mod navigation;
mod user_agent;

use navigation::{Decision, Guard};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Runtime, Url, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

const MAIN_WINDOW: &str = "main";

/// The server this run loads, resolved once at startup (see `config.rs`).
pub struct Target(pub Url);

fn main() {
    let target = config::target_url();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    allow_debug_target_in_splash_csp(&mut context, &target);

    tauri::Builder::default()
        // Registered first so a second launch exits before doing any other work.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main_window(app)
        }))
        .plugin(
            // Not VISIBLE or DECORATIONS: visibility belongs to the app (tray,
            // slice 4) and a saved `decorated: true` would undo the merged title
            // bar of slice 3.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .manage(Target(target.clone()))
        .invoke_handler(tauri::generate_handler![commands::app_info])
        .setup(move |app| {
            #[cfg(debug_assertions)]
            grant_debug_target(app, &target)?;
            create_main_window(app.handle(), target)?;
            Ok(())
        })
        .run(context)
        .expect("error while running Vault");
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
    user_agent::apply(&window, &version)?;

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

fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Debug builds only: gives the dev server (or a `VAULT_DESKTOP_URL` override)
/// the same `app_info` grant production has in `capabilities/main.json`. Done at
/// runtime so the grant does not exist in a release binary at all.
#[cfg(debug_assertions)]
fn grant_debug_target<R: Runtime, M: Manager<R>>(manager: &M, target: &Url) -> tauri::Result<()> {
    let production = Url::parse(config::PRODUCTION_URL).expect("production URL is valid");
    if target.origin() == production.origin() {
        return Ok(());
    }
    manager.add_capability(
        tauri::ipc::CapabilityBuilder::new("debug-target")
            .remote(format!("{}/*", target.origin().ascii_serialization()))
            .local(false)
            .window(MAIN_WINDOW)
            .permission("allow-app-info"),
    )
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
