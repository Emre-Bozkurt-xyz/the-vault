//! The remote origin's IPC surface, one list per window (plan §4.3, §13). The
//! static grants in `capabilities/main.json` (production origin and the
//! splash, window `main`) and `capabilities/capture.json` (production origin,
//! window `capture`) and the debug-only runtime grants for the dev server must
//! be the same; tests keep them in step.

/// Everything the splash and the Vault origin may call in the main window.
/// Nothing here takes a path, runs a program or opens a URL the page chooses:
/// `download_reveal` takes an id the shell issued this run, `settings_set` a
/// typed patch, `update_install` only installs what `update_check` found at
/// the configured, signature-checked feed.
///
/// - `core:event:allow-listen` / `allow-unlisten`: Tauri has no per-event scope,
///   so this lets the page listen to any event the app emits: `window-state`,
///   `settings-changed`, `capture-saved`, `download-started`,
///   `download-finished`, `update-available` (and Tauri's own window events).
///   Sign-in links are handled in Rust and never emitted.
/// - `core:window:allow-start-dragging` / `allow-internal-toggle-maximize`:
///   what Tauri's `data-tauri-drag-region` script invokes (drag, double-click).
// Read at runtime by debug builds only (release grants come from capabilities/).
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub const REMOTE_PERMISSIONS: &[&str] = &[
    "allow-app-info",
    "allow-sign-in-start",
    "allow-window-minimize",
    "allow-window-toggle-maximize",
    "allow-window-close",
    "allow-window-snap-layouts",
    "allow-window-state",
    "allow-window-set-frame-color",
    "allow-settings-get",
    "allow-settings-set",
    "allow-download-reveal",
    "allow-update-check",
    "allow-update-install",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "core:window:allow-start-dragging",
    "core:window:allow-internal-toggle-maximize",
];

/// Everything the Vault origin may call in the quick-capture popup: hide it,
/// report a save, open the main window, and listen (`capture-shown`).
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub const CAPTURE_PERMISSIONS: &[&str] = &[
    "allow-capture-hide",
    "allow-capture-done",
    "allow-capture-open-main",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{auth, config};
    use serde_json::Value;
    use std::collections::BTreeSet;

    fn json(text: &str) -> Value {
        serde_json::from_str(text).expect("valid JSON")
    }

    fn check_static(capability: &Value, list: &[&str], window: &str) {
        let granted: Vec<&str> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap())
            .collect();
        let granted_set: BTreeSet<&str> = granted.iter().copied().collect();
        let expected: BTreeSet<&str> = list.iter().copied().collect();
        assert_eq!(granted_set, expected);
        assert_eq!(granted.len(), list.len(), "no duplicates");

        // Production only; localhost is granted at runtime in debug builds.
        assert_eq!(
            capability["remote"]["urls"],
            serde_json::json!([format!("{}/*", config::PRODUCTION_URL)])
        );
        assert_eq!(capability["windows"], serde_json::json!([window]));
    }

    #[test]
    fn static_capabilities_match_the_runtime_lists() {
        let main = json(include_str!("../capabilities/main.json"));
        check_static(&main, REMOTE_PERMISSIONS, crate::MAIN_WINDOW);
        let capture = json(include_str!("../capabilities/capture.json"));
        check_static(&capture, CAPTURE_PERMISSIONS, crate::capture::CAPTURE_WINDOW);
        assert_eq!(capture["local"], false, "the popup never needs IPC for local pages");
    }

    #[test]
    fn the_windows_do_not_share_commands() {
        let app_commands = |list: &[&'static str]| -> BTreeSet<&'static str> {
            list.iter().copied().filter(|p| p.starts_with("allow-")).collect()
        };
        let main = app_commands(REMOTE_PERMISSIONS);
        let capture = app_commands(CAPTURE_PERMISSIONS);
        assert!(main.is_disjoint(&capture), "{:?}", main.intersection(&capture).collect::<Vec<_>>());
        assert_eq!(
            capture,
            BTreeSet::from(["allow-capture-hide", "allow-capture-done", "allow-capture-open-main"])
        );
    }

    #[test]
    fn every_app_command_is_declared_and_granted_somewhere() {
        // build.rs declares the commands (each then needs `allow-<name>`).
        let build = include_str!("../build.rs");
        let declared: BTreeSet<String> = build
            .lines()
            .map(str::trim)
            .filter(|l| l.starts_with('"') && l.ends_with("\","))
            .map(|l| format!("allow-{}", l.trim_matches(|c| c == '"' || c == ',').replace('_', "-")))
            .collect();
        let granted: BTreeSet<String> = REMOTE_PERMISSIONS
            .iter()
            .chain(CAPTURE_PERMISSIONS)
            .filter(|p| p.starts_with("allow-"))
            .map(|p| (*p).to_owned())
            .collect();
        assert_eq!(declared, granted);
    }

    #[test]
    fn no_broad_permissions_for_the_remote_origin() {
        for permission in REMOTE_PERMISSIONS.iter().chain(CAPTURE_PERMISSIONS) {
            assert!(
                permission.starts_with("allow-")
                    || matches!(
                        *permission,
                        "core:event:allow-listen"
                            | "core:event:allow-unlisten"
                            | "core:window:allow-start-dragging"
                            | "core:window:allow-internal-toggle-maximize"
                    ),
                "{permission}"
            );
        }
    }

    #[test]
    fn identities_and_schemes_match_the_configs() {
        let release = json(include_str!("../tauri.conf.json"));
        let dev = json(include_str!("../tauri.dev.conf.json"));
        let schemes = |config: &Value| config["plugins"]["deep-link"]["desktop"]["schemes"].clone();

        assert_eq!(release["identifier"], "com.ems-place.vault");
        assert_eq!(release["productName"], "Vault");
        assert_eq!(schemes(&release), serde_json::json!(["vault"]));

        assert_eq!(dev["identifier"], "com.ems-place.vault.dev");
        assert_eq!(dev["productName"], "Vault Dev");
        assert_eq!(schemes(&dev), serde_json::json!(["vault-dev"]));

        let expected = if cfg!(debug_assertions) { "vault-dev" } else { "vault" };
        assert_eq!(auth::SCHEME, expected);
        assert_eq!(crate::DEV_IDENTIFIER, dev["identifier"]);
    }

    #[test]
    fn the_page_receives_file_drops() {
        // Tauri's native drop handler swallows OS file drops on Windows, so the
        // page's HTML5 drop zones (uploads, Restore files) would never fire.
        let release = json(include_str!("../tauri.conf.json"));
        let main = &release["app"]["windows"][0];
        assert_eq!(main["label"], "main");
        assert_eq!(main["dragDropEnabled"], false);
        assert!(include_str!("capture.rs").contains(".disable_drag_drop_handler()"));
        // A dev override of the window list would drop the setting.
        assert!(json(include_str!("../tauri.dev.conf.json"))["app"]["windows"].is_null());
    }
}
