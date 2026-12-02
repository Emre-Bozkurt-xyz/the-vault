//! `app_info`. The other commands live with their feature (`auth.rs`:
//! `sign_in_start`; `window_controls.rs`: `window_*`; `settings.rs`,
//! `capture.rs`, `downloads.rs`, `updates.rs`); the lists the remote origin may
//! call, per window, are in `capability.rs`. Every command is
//! reachable from the production origin, so none may take a path, run a
//! program or open a URL the page chooses (plan §4.3, §13).

use serde::Serialize;
use tauri::{AppHandle, Runtime, State};

use crate::Target;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    /// The origin the shell loads, without a trailing slash.
    target_url: String,
    debug: bool,
}

#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>, target: State<'_, Target>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        target_url: target.0.origin().ascii_serialization(),
        debug: cfg!(debug_assertions),
    }
}
