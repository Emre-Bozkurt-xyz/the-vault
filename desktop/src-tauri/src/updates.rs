//! Shell updates (plan §11) through `tauri-plugin-updater`: GitHub Releases'
//! `latest.json`, verified with the updater key in `tauri.conf.json`.
//!
//! - `update_check` asks the endpoint and remembers what it found.
//! - `update_install` downloads, verifies and installs that update, then the
//!   app restarts (the NSIS installer relaunches it). On success it never
//!   returns: the process exits once the installer has started.
//! - Release builds check once in the background after launch, when the main
//!   window has reached the Vault origin and had time to hydrate, and emit
//!   `update-available` if there is one. Debug builds never check by themselves.
//!
//! Debug builds only: `VAULT_DESKTOP_UPDATE_URL` replaces the endpoint (for a
//! local test manifest). Release builds never read it.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[cfg_attr(debug_assertions, allow(dead_code))]
pub const AVAILABLE_EVENT: &str = "update-available";
#[cfg(debug_assertions)]
const ENDPOINT_ENV_VAR: &str = "VAULT_DESKTOP_UPDATE_URL";

// ---------------------------------------------------------------------------
// Pure parts (unit-tested)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub available: bool,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub error: Option<String>,
}

impl CheckResult {
    fn failed(error: String) -> Self {
        Self {
            error: Some(error),
            ..Self::default()
        }
    }
}

/// A short sentence for the Settings page; never the raw error.
pub fn check_error_message(err: &Error) -> String {
    match err {
        // GitHub answers 404 for `latest/download/latest.json` until a release
        // with that file is published; the updater reports that as no release.
        Error::ReleaseNotFound => "No published release was found yet.".to_owned(),
        Error::Reqwest(_) | Error::Network(_) => {
            "Couldn't reach the update server. Check your connection.".to_owned()
        }
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            "The latest release has no Windows build.".to_owned()
        }
        _ => "Couldn't read the update information.".to_owned(),
    }
}

pub fn install_error_message(err: &Error) -> String {
    match err {
        Error::Reqwest(_) | Error::Network(_) => {
            "Couldn't download the update. Check your connection.".to_owned()
        }
        Error::Minisign(_)
        | Error::SignatureUtf8(_)
        | Error::Base64(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => {
            "The update's signature didn't match, so it was not installed.".to_owned()
        }
        _ => "Couldn't install the update.".to_owned(),
    }
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

/// The update the last check found, for `update_install`.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

fn updater<R: Runtime>(app: &AppHandle<R>) -> tauri_plugin_updater::Result<tauri_plugin_updater::Updater> {
    #[allow(unused_mut)]
    let mut builder = app.updater_builder();
    #[cfg(debug_assertions)]
    if let Ok(raw) = std::env::var(ENDPOINT_ENV_VAR) {
        if let Ok(url) = tauri::Url::parse(raw.trim()) {
            eprintln!("[vault] update endpoint overridden (debug build): {url}");
            builder = builder.endpoints(vec![url])?;
        }
    }
    builder.timeout(std::time::Duration::from_secs(20)).build()
}

async fn check<R: Runtime>(app: &AppHandle<R>) -> CheckResult {
    let found = match updater(app) {
        Ok(updater) => updater.check().await,
        Err(err) => Err(err),
    };
    let pending = app.state::<PendingUpdate>();
    match found {
        Ok(Some(update)) => {
            let result = CheckResult {
                available: true,
                version: Some(update.version.clone()),
                notes: update.body.clone().filter(|n| !n.trim().is_empty()),
                error: None,
            };
            *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(update);
            result
        }
        Ok(None) => {
            *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
            CheckResult::default()
        }
        Err(err) => {
            eprintln!("[vault] update check failed: {err}");
            CheckResult::failed(check_error_message(&err))
        }
    }
}

#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Result<CheckResult, String> {
    Ok(check(&app).await)
}

/// Installs the update the last check found. Rejects when there is none or
/// when it fails; on success the app exits into the installer, which
/// restarts it, so the call never returns.
#[tauri::command]
pub async fn update_install<R: Runtime>(
    app: AppHandle<R>,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "There is no update to install. Check for updates first.".to_owned())?;
    // The installer restarts the app with this run's arguments; if this run
    // was a login launch (`--hidden`), still show the window after the update.
    app.state::<crate::settings::SettingsStore>()
        .update(|s| s.show_on_next_start = true);
    let result = update.download_and_install(|_, _| {}, || {}).await;
    // Only reached when it failed (success exits the process).
    app.state::<crate::settings::SettingsStore>()
        .update(|s| s.show_on_next_start = false);
    result.map_err(|err| {
        eprintln!("[vault] update install failed: {err}");
        install_error_message(&err)
    })
}

/// Release builds: one background check per launch, emitted to the main
/// window only after it has been on the Vault origin for a while, because
/// the page subscribes when it hydrates.
#[cfg(not(debug_assertions))]
pub fn check_after_launch<R: Runtime>(app: &AppHandle<R>) {
    use std::time::Duration;
    use tauri::{Emitter, EventTarget};

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let target = app.state::<crate::Target>().0.origin();
        // Wait (up to 10 minutes) for the main window to leave the splash.
        for _ in 0..300 {
            let on_site = app
                .get_webview_window(crate::MAIN_WINDOW)
                .and_then(|w| w.url().ok())
                .is_some_and(|u| u.origin() == target);
            if on_site {
                break;
            }
            tokio_sleep(Duration::from_secs(2)).await;
        }
        tokio_sleep(Duration::from_secs(8)).await;
        let result = check(&app).await;
        if let (true, Some(version)) = (result.available, result.version) {
            #[derive(Clone, Serialize)]
            struct Available {
                version: String,
            }
            let target = EventTarget::webview_window(crate::MAIN_WINDOW);
            if let Err(err) = app.emit_to(target, AVAILABLE_EVENT, Available { version }) {
                eprintln!("[vault] could not emit {AVAILABLE_EVENT}: {err}");
            }
        }
    });
}

#[cfg(not(debug_assertions))]
async fn tokio_sleep(duration: std::time::Duration) {
    // Tauri's async runtime is tokio; a blocking sleep on a spawn_blocking
    // thread keeps this independent of tokio's feature flags.
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_result_shape() {
        assert_eq!(
            serde_json::to_string(&CheckResult::default()).unwrap(),
            r#"{"available":false,"version":null,"notes":null,"error":null}"#
        );
    }

    #[test]
    fn errors_are_sentences() {
        assert_eq!(check_error_message(&Error::ReleaseNotFound), "No published release was found yet.");
        assert_eq!(
            check_error_message(&Error::TargetsNotFound(vec!["windows-x86_64".into()])),
            "The latest release has no Windows build."
        );
        assert_eq!(check_error_message(&Error::EmptyEndpoints), "Couldn't read the update information.");
        assert_eq!(install_error_message(&Error::EmptyEndpoints), "Couldn't install the update.");
    }

    #[test]
    fn updater_config_is_the_release_feed() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        assert_eq!(
            updater["endpoints"],
            serde_json::json!(["https://github.com/Emre-Bozkurt-xyz/the-vault/releases/latest/download/latest.json"])
        );
        assert!(updater["pubkey"].as_str().is_some_and(|k| k.len() > 100));
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(config["bundle"]["windows"]["nsis"]["installMode"], "currentUser");
        // No insecure-transport escape hatch in the shipped config.
        assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
    }
}
