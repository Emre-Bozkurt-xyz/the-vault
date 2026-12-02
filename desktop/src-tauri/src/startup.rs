//! Launch at login (plan §8, D6) and the hidden start that comes with it.
//!
//! `tauri-plugin-autostart` writes a per-user `Run` value named after the
//! product ("Vault", or "Vault Dev" for debug builds) pointing at this exe with
//! `--hidden`, so a login launch starts in the tray. The page and the tray are
//! always shown the registry's real state, which Task Manager can also change.

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

use crate::settings::SettingsStore;

/// The argument the login launch passes: start with the window hidden.
pub const HIDDEN_ARG: &str = "--hidden";

/// True when `args` (without the exe) ask for a hidden start.
pub fn wants_hidden<S: AsRef<str>>(args: &[S]) -> bool {
    args.iter().any(|a| a.as_ref() == HIDDEN_ARG)
}

/// Whether this start should keep the main window hidden: a login launch,
/// unless an update restart asked to show the window once (that restart
/// inherits the login launch's arguments). Clears the one-shot flag.
pub fn start_hidden<R: Runtime>(app: &AppHandle<R>) -> bool {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let store = app.state::<SettingsStore>();
    let show_once = store.get().show_on_next_start;
    if show_once {
        store.update(|s| s.show_on_next_start = false);
    }
    wants_hidden(&args) && !show_once
}

/// The real state: the `Run` value exists and Task Manager has not disabled it.
pub fn launch_at_login_now<R: Runtime>(app: &AppHandle<R>) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Turns launch at login on or off and records the result. Errors are short
/// sentences for the page.
pub fn set_launch_at_login<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable().map(|()| forget_task_manager_entry(app))
    };
    result.map_err(|err| {
        eprintln!("[vault] could not change launch at login: {err}");
        if enabled {
            "Couldn't turn on launch at login.".to_owned()
        } else {
            "Couldn't turn off launch at login.".to_owned()
        }
    })?;
    let now = launch_at_login_now(app).unwrap_or(enabled);
    app.state::<SettingsStore>().update(|s| s.launch_at_login = now);
    crate::tray::sync_launch_at_login(app, now);
    Ok(())
}

/// At startup: if launch at login is on, rewrite the `Run` value so it points
/// at this exe (it may have moved, e.g. after an update to a new folder).
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let enabled = launch_at_login_now(app).unwrap_or(false);
    if enabled {
        if let Err(err) = app.autolaunch().enable() {
            eprintln!("[vault] could not refresh launch at login: {err}");
        }
    }
    app.state::<SettingsStore>().update(|s| s.launch_at_login = enabled);
}

/// `auto-launch` deletes the `Run` value on disable but leaves the matching
/// `Explorer\StartupApproved\Run` value it wrote on enable; remove that too, so
/// turning the setting off leaves nothing behind.
fn forget_task_manager_entry<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
        use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW, HKEY_CURRENT_USER};

        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
        let name = wide(&app.package_info().name);
        // SAFETY: both strings are NUL-terminated and outlive the call.
        let status = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) };
        if status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND {
            eprintln!("[vault] could not remove the StartupApproved entry (error {status})");
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_flag_detection() {
        assert!(wants_hidden(&["--hidden"]));
        assert!(wants_hidden(&["x", "--hidden"]));
        assert!(!wants_hidden::<&str>(&[]));
        assert!(!wants_hidden(&["--Hidden"]));
        assert!(!wants_hidden(&["vault://auth?x=--hidden"]));
    }
}
