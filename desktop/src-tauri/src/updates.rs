//! Shell updates (plan §11) through `tauri-plugin-updater`: GitHub Releases'
//! `latest.json`, verified with the updater key in `tauri.conf.json`.
//!
//! - `update_check` asks the endpoint and remembers what it found.
//! - `update_install` downloads, verifies and installs that update, then the
//!   app restarts (the NSIS installer relaunches it). On success it never
//!   returns: the process exits once the installer has started.
//! - Release builds check in the background (`run_in_background`): first once
//!   the main window has reached the Vault origin and had time to hydrate, then
//!   every hour, and sooner (after 15 minutes) when the window is brought back
//!   from the tray. A new version is downloaded and verified right away and
//!   `update-ready` is emitted, so the prompt is just "Restart to update"; if
//!   the download fails, `update-available` is emitted instead. Each version
//!   is announced once per run. Debug builds never check by themselves.
//! - A downloaded update installs when the user quits Vault (`install_on_quit`,
//!   from the tray's Quit or a close that quits), without restarting it.
//!
//! Debug builds only: `VAULT_DESKTOP_UPDATE_URL` replaces the endpoint (for a
//! local test manifest). Release builds never read it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[cfg_attr(debug_assertions, allow(dead_code))]
pub const AVAILABLE_EVENT: &str = "update-available";
#[cfg_attr(debug_assertions, allow(dead_code))]
pub const READY_EVENT: &str = "update-ready";

/// How often the background loop checks.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub const CHECK_EVERY: Duration = Duration::from_secs(60 * 60);
/// Bringing the window back from the tray checks again once this has passed.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub const RECHECK_ON_SHOW_AFTER: Duration = Duration::from_secs(15 * 60);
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

/// Whether the background loop should check now: never checked, an hour
/// since the last check, or the window came back and 15 minutes have passed.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub fn check_due(since_last: Option<Duration>, window_shown: bool) -> bool {
    match since_last {
        None => true,
        Some(elapsed) => elapsed >= CHECK_EVERY || (window_shown && elapsed >= RECHECK_ON_SHOW_AFTER),
    }
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

/// A verified installer downloaded in the background, with the update it is for.
#[derive(Default)]
pub struct ReadyUpdate(Mutex<Option<(Update, Vec<u8>)>>);

/// The background loop's bookkeeping.
#[derive(Default)]
#[cfg_attr(debug_assertions, allow(dead_code))]
pub struct Schedule {
    last_check: Mutex<Option<Instant>>,
    window_shown: AtomicBool,
    /// The last version announced to the page, so each is announced once.
    announced: Mutex<Option<String>>,
}

impl Schedule {
    /// The window came back (tray, taskbar, a link): check soon if it's been a while.
    pub fn window_shown(&self) {
        self.window_shown.store(true, Ordering::Relaxed);
    }
}

#[cfg_attr(debug_assertions, allow(dead_code))]
fn ready_version<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.state::<ReadyUpdate>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|(update, _)| update.version.clone())
}

/// Saves the window's size and place before the installer ends the process
/// (`install` exits without the usual shutdown, which is when they are saved).
fn save_window_state<R: Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_window_state::AppHandleExt;
    if let Err(err) = app.save_window_state(crate::WINDOW_STATE_FLAGS) {
        eprintln!("[vault] could not save the window state: {err}");
    }
}

/// Quitting with a downloaded update installs it (no restart): the NSIS
/// installer runs passively and the process exits. Returns false when there
/// is nothing to install or it could not start, and the quit goes on as usual.
pub fn install_on_quit<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some((update, bytes)) = app.state::<ReadyUpdate>().0.lock().unwrap_or_else(|e| e.into_inner()).take() else {
        return false;
    };
    save_window_state(app);
    match update.restart_after_install(false).install(&bytes) {
        Ok(()) => true,
        Err(err) => {
            eprintln!("[vault] could not install the update on quit: {err}");
            false
        }
    }
}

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
    // Already downloaded in the background: install those bytes (verified
    // again by `install`) instead of fetching them a second time.
    let ready_state = app.state::<ReadyUpdate>();
    let ready = {
        let mut slot = ready_state.0.lock().unwrap_or_else(|e| e.into_inner());
        match slot.as_ref() {
            Some((ready, _)) if ready.version == update.version => slot.take().map(|(_, bytes)| bytes),
            _ => None,
        }
    };
    // The installer restarts the app with this run's arguments; if this run
    // was a login launch (`--hidden`), still show the window after the update.
    app.state::<crate::settings::SettingsStore>()
        .update(|s| s.show_on_next_start = true);
    save_window_state(&app);
    let result = match ready {
        Some(bytes) => update.install(&bytes),
        None => update.download_and_install(|_, _| {}, || {}).await,
    };
    // Only reached when it failed (success exits the process).
    app.state::<crate::settings::SettingsStore>()
        .update(|s| s.show_on_next_start = false);
    result.map_err(|err| {
        eprintln!("[vault] update install failed: {err}");
        install_error_message(&err)
    })
}

/// Release builds: the background update loop. The first check waits until
/// the main window has been on the Vault origin for a while, because the page
/// subscribes when it hydrates; after that it wakes every minute and checks
/// when `check_due` says so.
#[cfg(not(debug_assertions))]
pub fn run_in_background<R: Runtime>(app: &AppHandle<R>) {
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
        loop {
            let schedule = app.state::<Schedule>();
            let since_last = schedule.last_check.lock().unwrap_or_else(|e| e.into_inner()).map(|at| at.elapsed());
            let shown = schedule.window_shown.swap(false, Ordering::Relaxed);
            if check_due(since_last, shown) {
                *schedule.last_check.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
                background_round(&app).await;
            }
            tokio_sleep(Duration::from_secs(60)).await;
        }
    });
}

/// One background check: download a new version and announce it once.
#[cfg(not(debug_assertions))]
async fn background_round<R: Runtime>(app: &AppHandle<R>) {
    let result = check(app).await;
    let (true, Some(version)) = (result.available, result.version) else { return };
    if ready_version(app).as_deref() == Some(version.as_str()) {
        return;
    }
    let update = app.state::<PendingUpdate>().0.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let Some(update) = update.filter(|u| u.version == version) else { return };
    let event = match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            *app.state::<ReadyUpdate>().0.lock().unwrap_or_else(|e| e.into_inner()) = Some((update, bytes));
            READY_EVENT
        }
        Err(err) => {
            eprintln!("[vault] background update download failed: {err}");
            AVAILABLE_EVENT
        }
    };
    announce(app, event, version);
}

/// Tells the page about `version`, once per version per run.
#[cfg(not(debug_assertions))]
fn announce<R: Runtime>(app: &AppHandle<R>, event: &str, version: String) {
    use tauri::{Emitter, EventTarget};

    let schedule = app.state::<Schedule>();
    let mut announced = schedule.announced.lock().unwrap_or_else(|e| e.into_inner());
    // A version whose download failed earlier is announced again once it is ready.
    let key = format!("{event}:{version}");
    if announced.as_deref() == Some(key.as_str()) {
        return;
    }
    #[derive(Clone, Serialize)]
    struct Payload {
        version: String,
    }
    let target = EventTarget::webview_window(crate::MAIN_WINDOW);
    match app.emit_to(target, event, Payload { version }) {
        Ok(()) => *announced = Some(key),
        Err(err) => eprintln!("[vault] could not emit {event}: {err}"),
    }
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
    fn checks_hourly_and_sooner_when_the_window_comes_back() {
        let minutes = |m: u64| Some(Duration::from_secs(m * 60));
        assert!(check_due(None, false), "first check");
        assert!(!check_due(minutes(10), false));
        assert!(!check_due(minutes(10), true), "a reopen right after a check waits");
        assert!(check_due(minutes(16), true));
        assert!(!check_due(minutes(59), false));
        assert!(check_due(minutes(60), false));
    }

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
