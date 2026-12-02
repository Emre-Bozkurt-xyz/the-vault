//! Desktop-local settings (plan §8): close to tray, launch at login, the
//! quick-capture hotkey. Kept in `desktop-settings.json` in the app's config
//! directory (per identity, so "Vault Dev" has its own), written atomically,
//! and never fatal: a missing or unreadable file means defaults, rewritten.
//!
//! The page reads and changes them through `settings_get` / `settings_set`;
//! the tray's Launch at login checkbox changes one from outside the page and
//! emits `settings-changed` to the main window.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, State};

use crate::accelerator;

pub const FILE_NAME: &str = "desktop-settings.json";
pub const CHANGED_EVENT: &str = "settings-changed";
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Alt+Space";

// ---------------------------------------------------------------------------
// Pure parts (unit-tested)
// ---------------------------------------------------------------------------

/// What is on disk. `trayHintShown` and `showOnNextStart` are internal and
/// never reach the page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    pub close_to_tray: bool,
    /// Last value the app set. The page is shown the real registry state
    /// (`launch_at_login_now`), which the user can also change in Task Manager.
    pub launch_at_login: bool,
    /// An accelerator (`None` = hotkey off). Kept even when it cannot be
    /// registered, so Settings can show what was asked for and why it failed.
    pub capture_shortcut: Option<String>,
    /// The one-time "still running in the tray" notification was shown.
    pub tray_hint_shown: bool,
    /// Set just before an update restarts the app, so a restart that inherits
    /// the login launch's `--hidden` still shows the window once.
    pub show_on_next_start: bool,
}

impl Default for Stored {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            launch_at_login: false,
            capture_shortcut: Some(DEFAULT_SHORTCUT.to_owned()),
            tray_hint_shown: false,
            show_on_next_start: false,
        }
    }
}

/// Reads settings from the file's text. Never fails: each field that is
/// missing or has the wrong type falls back to its default. The flag is true
/// when the file should be rewritten (absent, corrupt, or partly invalid).
pub fn parse_stored(text: Option<&str>) -> (Stored, bool) {
    let defaults = Stored::default();
    let Some(Ok(Value::Object(map))) = text.map(serde_json::from_str::<Value>) else {
        return (defaults, true);
    };
    let mut repaired = false;
    let mut flag = |key: &str, default: bool| match map.get(key) {
        Some(Value::Bool(value)) => *value,
        _ => {
            repaired = true;
            default
        }
    };
    let close_to_tray = flag("closeToTray", defaults.close_to_tray);
    let launch_at_login = flag("launchAtLogin", defaults.launch_at_login);
    let tray_hint_shown = flag("trayHintShown", defaults.tray_hint_shown);
    let show_on_next_start = flag("showOnNextStart", defaults.show_on_next_start);
    let capture_shortcut = match map.get("captureShortcut") {
        Some(Value::Null) => None,
        Some(Value::String(s)) if s.len() <= accelerator::MAX_LEN => Some(s.clone()),
        _ => {
            repaired = true;
            defaults.capture_shortcut.clone()
        }
    };
    let known = ["closeToTray", "launchAtLogin", "captureShortcut", "trayHintShown", "showOnNextStart"];
    if map.keys().any(|k| !known.contains(&k.as_str())) {
        repaired = true;
    }
    let stored = Stored {
        close_to_tray,
        launch_at_login,
        capture_shortcut,
        tray_hint_shown,
        show_on_next_start,
    };
    (stored, repaired)
}

/// `settings_set`'s argument. Unknown keys are an error, so a typo in the
/// page never silently does nothing.
#[derive(Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Patch {
    #[serde(default)]
    pub close_to_tray: Option<bool>,
    #[serde(default)]
    pub launch_at_login: Option<bool>,
    /// Absent: unchanged. `null`: hotkey off. A string: the new accelerator.
    #[serde(default, deserialize_with = "present")]
    pub capture_shortcut: Option<Option<String>>,
}

/// Distinguishes `"captureShortcut": null` (Some(None)) from an absent key (None).
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

impl Patch {
    pub fn validate(&self) -> Result<(), String> {
        match &self.capture_shortcut {
            Some(Some(s)) if s.len() > accelerator::MAX_LEN => {
                Err("captureShortcut is too long".to_owned())
            }
            _ => Ok(()),
        }
    }
}

/// What applying a patch changed, so the caller re-registers only what it must.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
    pub shortcut_changed: bool,
}

impl Stored {
    /// Applies everything except launch at login, which the caller changes in
    /// the registry first. A valid accelerator is stored in canonical form;
    /// an invalid one is stored as given (its error is reported instead).
    pub fn apply(&mut self, patch: &Patch) -> Applied {
        let mut applied = Applied::default();
        if let Some(close) = patch.close_to_tray {
            self.close_to_tray = close;
        }
        if let Some(shortcut) = &patch.capture_shortcut {
            let next = shortcut
                .as_deref()
                .map(|raw| accelerator::normalize(raw).unwrap_or_else(|_| raw.to_owned()));
            applied.shortcut_changed = next != self.capture_shortcut;
            self.capture_shortcut = next;
        }
        applied
    }
}

/// The page's view of the settings (`settings_get`, `settings_set`, `settings-changed`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub close_to_tray: bool,
    pub launch_at_login: bool,
    pub capture_shortcut: Option<String>,
    pub capture_shortcut_error: Option<String>,
}

/// Writes `text` to `path` through a temporary file in the same directory and
/// a rename, so a crash never leaves a half-written settings file.
pub fn write_atomically(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    // std::fs::rename replaces an existing file on Windows (MOVEFILE_REPLACE_EXISTING).
    std::fs::rename(&tmp, path)
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

pub struct SettingsStore {
    path: Option<PathBuf>,
    stored: Mutex<Stored>,
    /// Why the hotkey is not active, if it is not (set by `shortcut.rs`).
    shortcut_error: Mutex<Option<String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl SettingsStore {
    /// Loads the file (or defaults) and rewrites it if it needed repair.
    pub fn load(path: Option<PathBuf>) -> Self {
        let text = path.as_deref().and_then(|p| std::fs::read_to_string(p).ok());
        let (stored, repaired) = parse_stored(text.as_deref());
        let store = Self {
            path,
            stored: Mutex::new(stored),
            shortcut_error: Mutex::new(None),
        };
        if repaired {
            if text.is_some() {
                eprintln!("[vault] {FILE_NAME} was unreadable or incomplete; repaired it");
            }
            store.save();
        }
        store
    }

    pub fn get(&self) -> Stored {
        lock(&self.stored).clone()
    }

    /// Changes the stored settings and writes them out.
    pub fn update<T>(&self, change: impl FnOnce(&mut Stored) -> T) -> T {
        let mut stored = lock(&self.stored);
        let result = change(&mut stored);
        self.write(&stored);
        result
    }

    fn save(&self) {
        self.write(&lock(&self.stored));
    }

    fn write(&self, stored: &Stored) {
        let Some(path) = &self.path else { return };
        let text = serde_json::to_string_pretty(stored).expect("settings serialize");
        if let Err(err) = write_atomically(path, &text) {
            eprintln!("[vault] could not save {FILE_NAME}: {err}");
        }
    }

    pub fn set_shortcut_error(&self, error: Option<String>) {
        *lock(&self.shortcut_error) = error;
    }

    pub fn shortcut_error(&self) -> Option<String> {
        lock(&self.shortcut_error).clone()
    }
}

/// `{app config dir}/desktop-settings.json`, e.g.
/// `%APPDATA%\com.ems-place.vault\desktop-settings.json`.
pub fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    match app.path().app_config_dir() {
        Ok(dir) => Some(dir.join(FILE_NAME)),
        Err(err) => {
            eprintln!("[vault] no config directory; settings will not persist: {err}");
            None
        }
    }
}

/// The page's view, with launch at login read from the registry.
pub fn snapshot<R: Runtime>(app: &AppHandle<R>) -> DesktopSettings {
    let store = app.state::<SettingsStore>();
    let stored = store.get();
    DesktopSettings {
        close_to_tray: stored.close_to_tray,
        launch_at_login: crate::startup::launch_at_login_now(app).unwrap_or(stored.launch_at_login),
        capture_shortcut: stored.capture_shortcut,
        capture_shortcut_error: store.shortcut_error(),
    }
}

/// Tells the main window that a setting changed outside the page (the tray).
pub fn emit_changed<R: Runtime>(app: &AppHandle<R>) {
    let target = EventTarget::webview_window(crate::MAIN_WINDOW);
    if let Err(err) = app.emit_to(target, CHANGED_EVENT, snapshot(app)) {
        eprintln!("[vault] could not emit {CHANGED_EVENT}: {err}");
    }
}

#[tauri::command]
pub fn settings_get<R: Runtime>(app: AppHandle<R>) -> DesktopSettings {
    snapshot(&app)
}

/// Applies `patch` and returns the full settings. Rejects unknown keys (at
/// deserialization) and an over-long shortcut. A shortcut that cannot be
/// registered is not an error here: it is stored, and `captureShortcutError`
/// says why it is inactive.
#[tauri::command]
pub fn settings_set<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, SettingsStore>,
    patch: Patch,
) -> Result<DesktopSettings, String> {
    patch.validate()?;
    if let Some(enabled) = patch.launch_at_login {
        crate::startup::set_launch_at_login(&app, enabled)?;
    }
    let applied = store.update(|stored| stored.apply(&patch));
    if applied.shortcut_changed {
        crate::shortcut::apply(&app);
    }
    Ok(snapshot(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch(json: &str) -> Result<Patch, String> {
        serde_json::from_str(json).map_err(|e| e.to_string())
    }

    #[test]
    fn defaults() {
        let d = Stored::default();
        assert!(d.close_to_tray);
        assert!(!d.launch_at_login);
        assert_eq!(d.capture_shortcut.as_deref(), Some("Ctrl+Alt+Space"));
        assert!(!d.tray_hint_shown);
        assert!(!d.show_on_next_start);
    }

    #[test]
    fn missing_or_corrupt_files_fall_back_and_ask_for_a_rewrite() {
        for text in [None, Some(""), Some("{"), Some("null"), Some("[]"), Some("\"x\""), Some("\u{feff}{}")] {
            assert_eq!(parse_stored(text), (Stored::default(), true), "{text:?}");
        }
    }

    #[test]
    fn a_complete_file_round_trips_without_a_rewrite() {
        let stored = Stored {
            close_to_tray: false,
            launch_at_login: true,
            capture_shortcut: None,
            tray_hint_shown: true,
            show_on_next_start: true,
        };
        let text = serde_json::to_string(&stored).unwrap();
        assert_eq!(parse_stored(Some(&text)), (stored, false));
        assert!(text.contains("\"captureShortcut\":null"), "{text}");
    }

    #[test]
    fn bad_fields_are_repaired_one_by_one() {
        let (stored, repaired) = parse_stored(Some(
            r#"{"closeToTray":"no","launchAtLogin":true,"captureShortcut":42,"trayHintShown":true}"#,
        ));
        assert!(repaired);
        assert!(stored.close_to_tray, "wrong type -> default");
        assert!(stored.launch_at_login);
        assert_eq!(stored.capture_shortcut.as_deref(), Some(DEFAULT_SHORTCUT));
        assert!(stored.tray_hint_shown);

        let long = format!(r#"{{"captureShortcut":"{}"}}"#, "A".repeat(200));
        assert_eq!(parse_stored(Some(&long)).0.capture_shortcut.as_deref(), Some(DEFAULT_SHORTCUT));

        let (_, repaired) = parse_stored(Some(
            r#"{"closeToTray":true,"launchAtLogin":false,"captureShortcut":null,"trayHintShown":false,"showOnNextStart":false,"extra":1}"#,
        ));
        assert!(repaired, "unknown keys are dropped on rewrite");
    }

    #[test]
    fn patch_shapes() {
        assert_eq!(patch("{}"), Ok(Patch::default()));
        assert_eq!(
            patch(r#"{"closeToTray":false,"launchAtLogin":true,"captureShortcut":"Ctrl+K"}"#),
            Ok(Patch {
                close_to_tray: Some(false),
                launch_at_login: Some(true),
                capture_shortcut: Some(Some("Ctrl+K".into())),
            })
        );
        assert_eq!(
            patch(r#"{"captureShortcut":null}"#),
            Ok(Patch {
                capture_shortcut: Some(None),
                ..Patch::default()
            })
        );
    }

    #[test]
    fn patch_rejects_unknown_keys_and_wrong_types() {
        for bad in [
            r#"{"closeToTray":true,"trayHintShown":true}"#,
            r#"{"captureShortcutError":"x"}"#,
            r#"{"close_to_tray":true}"#,
            r#"{"closeToTray":"yes"}"#,
            r#"{"captureShortcut":5}"#,
        ] {
            assert!(patch(bad).is_err(), "{bad}");
        }
        let err = patch(r#"{"foo":1}"#).unwrap_err();
        assert!(err.contains("unknown field `foo`"), "{err}");
    }

    #[test]
    fn over_long_shortcuts_are_rejected() {
        let p = Patch {
            capture_shortcut: Some(Some("A".repeat(65))),
            ..Patch::default()
        };
        assert!(p.validate().is_err());
        let ok = Patch {
            capture_shortcut: Some(Some("A".repeat(64))),
            ..Patch::default()
        };
        assert!(ok.validate().is_ok());
    }

    #[test]
    fn apply_merges_and_normalizes() {
        let mut s = Stored::default();
        let applied = s.apply(&Patch {
            close_to_tray: Some(false),
            ..Patch::default()
        });
        assert!(!s.close_to_tray);
        assert!(!applied.shortcut_changed);

        // Same shortcut in another spelling: stored canonically, not a change.
        let applied = s.apply(&Patch {
            capture_shortcut: Some(Some("alt+ctrl+space".into())),
            ..Patch::default()
        });
        assert_eq!(s.capture_shortcut.as_deref(), Some("Ctrl+Alt+Space"));
        assert!(!applied.shortcut_changed);

        let applied = s.apply(&Patch {
            capture_shortcut: Some(Some("ctrl+shift+k".into())),
            ..Patch::default()
        });
        assert_eq!(s.capture_shortcut.as_deref(), Some("Ctrl+Shift+K"));
        assert!(applied.shortcut_changed);

        // Unparseable: kept as requested.
        s.apply(&Patch {
            capture_shortcut: Some(Some("Ctrl+Nope".into())),
            ..Patch::default()
        });
        assert_eq!(s.capture_shortcut.as_deref(), Some("Ctrl+Nope"));

        let applied = s.apply(&Patch {
            capture_shortcut: Some(None),
            ..Patch::default()
        });
        assert_eq!(s.capture_shortcut, None);
        assert!(applied.shortcut_changed);
        assert!(!s.close_to_tray, "untouched fields stay");
    }

    #[test]
    fn page_payload_is_camel_case() {
        let payload = DesktopSettings {
            close_to_tray: true,
            launch_at_login: false,
            capture_shortcut: Some("Ctrl+Alt+Space".into()),
            capture_shortcut_error: None,
        };
        assert_eq!(
            serde_json::to_string(&payload).unwrap(),
            r#"{"closeToTray":true,"launchAtLogin":false,"captureShortcut":"Ctrl+Alt+Space","captureShortcutError":null}"#
        );
    }

    #[test]
    fn store_survives_a_corrupt_file_and_writes_atomically() {
        let dir = std::env::temp_dir().join(format!("vault-settings-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join(FILE_NAME);

        // Missing: defaults, and the file is created.
        let store = SettingsStore::load(Some(path.clone()));
        assert_eq!(store.get(), Stored::default());
        assert_eq!(parse_stored(std::fs::read_to_string(&path).ok().as_deref()), (Stored::default(), false));

        store.update(|s| s.close_to_tray = false);
        assert!(!SettingsStore::load(Some(path.clone())).get().close_to_tray);
        assert!(!path.with_extension("json.tmp").exists(), "no temp file left behind");

        std::fs::write(&path, "{ not json").unwrap();
        let store = SettingsStore::load(Some(path.clone()));
        assert_eq!(store.get(), Stored::default());
        let rewritten = std::fs::read_to_string(&path).unwrap();
        assert_eq!(parse_stored(Some(&rewritten)), (Stored::default(), false));

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
