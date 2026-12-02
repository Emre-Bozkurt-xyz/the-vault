//! The global quick-capture hotkey (plan §9). Registered at startup from the
//! `captureShortcut` setting and again whenever it changes. Failures never
//! panic: the hotkey stays off and `captureShortcutError` says why.

use std::str::FromStr;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::accelerator;
use crate::settings::SettingsStore;

/// The shortcut this app currently holds, if any.
#[derive(Default)]
pub struct Registered(Mutex<Option<Shortcut>>);

/// A short sentence for a registration failure. `global_hotkey` reports
/// `ERROR_HOTKEY_ALREADY_REGISTERED` as "HotKey already registered: …".
pub fn registration_message(accel: &str, os_error: &str) -> String {
    if os_error.to_ascii_lowercase().contains("already registered") {
        format!("{accel} is already used by another app.")
    } else {
        format!("{accel} couldn't be set up as a shortcut.")
    }
}

/// (Re)registers the hotkey from the stored setting.
pub fn apply<R: Runtime>(app: &AppHandle<R>) {
    let store = app.state::<SettingsStore>();
    let registered = app.state::<Registered>();
    let mut current = registered.0.lock().unwrap_or_else(|e| e.into_inner());

    if let Some(old) = current.take() {
        if let Err(err) = app.global_shortcut().unregister(old) {
            eprintln!("[vault] could not release the old capture shortcut: {err}");
        }
    }

    let Some(raw) = store.get().capture_shortcut else {
        store.set_shortcut_error(None);
        return;
    };
    let accel = match accelerator::normalize(&raw) {
        Ok(accel) => accel,
        Err(err) => {
            store.set_shortcut_error(Some(err.message(&raw)));
            return;
        }
    };
    let shortcut = match Shortcut::from_str(&accel) {
        Ok(shortcut) => shortcut,
        Err(err) => {
            eprintln!("[vault] {accel:?} did not parse as a hotkey: {err}");
            store.set_shortcut_error(Some(accelerator::AcceleratorError::Invalid.message(&raw)));
            return;
        }
    };
    let result = app.global_shortcut().on_shortcut(shortcut, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            crate::capture::toggle(app);
        }
    });
    match result {
        Ok(()) => {
            *current = Some(shortcut);
            store.set_shortcut_error(None);
        }
        Err(err) => {
            eprintln!("[vault] could not register {accel}: {err}");
            store.set_shortcut_error(Some(registration_message(&accel, &err.to_string())));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages() {
        assert_eq!(
            registration_message("Ctrl+Alt+Space", "HotKey already registered: HotKey { mods: ... }"),
            "Ctrl+Alt+Space is already used by another app."
        );
        assert_eq!(
            registration_message("Ctrl+Alt+K", "Access is denied. (os error 5)"),
            "Ctrl+Alt+K couldn't be set up as a shortcut."
        );
    }
}
