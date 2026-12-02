//! The remote origin's IPC surface in one list (plan §4.3, §13). The static
//! grant in `capabilities/main.json` (production origin and the splash) and the
//! debug-only runtime grant for the dev server must be the same; a test keeps
//! them in step.

/// Everything the splash and the Vault origin may call. Nothing here takes a
/// path, runs a program or opens a URL the page chooses.
///
/// - `core:event:allow-listen` / `allow-unlisten`: Tauri has no per-event scope,
///   so this lets the page listen to any event the app emits. The app emits
///   only `window-state` (and Tauri's own window events); sign-in links are
///   handled in Rust and never emitted.
/// - `core:window:allow-start-dragging` / `allow-internal-toggle-maximize`:
///   what Tauri's `data-tauri-drag-region` script invokes (drag, double-click).
pub const REMOTE_PERMISSIONS: &[&str] = &[
    "allow-app-info",
    "allow-sign-in-start",
    "allow-window-minimize",
    "allow-window-toggle-maximize",
    "allow-window-close",
    "allow-window-snap-layouts",
    "allow-window-state",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "core:window:allow-start-dragging",
    "core:window:allow-internal-toggle-maximize",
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

    #[test]
    fn static_capability_matches_the_runtime_list() {
        let capability = json(include_str!("../capabilities/main.json"));
        let granted: BTreeSet<&str> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap())
            .collect();
        let expected: BTreeSet<&str> = REMOTE_PERMISSIONS.iter().copied().collect();
        assert_eq!(granted, expected);
        assert_eq!(granted.len(), REMOTE_PERMISSIONS.len(), "no duplicates");

        // Production only; localhost is granted at runtime in debug builds.
        assert_eq!(
            capability["remote"]["urls"],
            serde_json::json!([format!("{}/*", config::PRODUCTION_URL)])
        );
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
    }

    #[test]
    fn no_broad_permissions_for_the_remote_origin() {
        for permission in REMOTE_PERMISSIONS {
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
}
