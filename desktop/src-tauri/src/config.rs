//! Which Vault server the shell loads.

use tauri::Url;

pub const PRODUCTION_URL: &str = "https://vault.ems-place.com";
const DEBUG_DEFAULT_URL: &str = "http://localhost:3000";
const OVERRIDE_ENV_VAR: &str = "VAULT_DESKTOP_URL";

/// The server for this build. Release builds never read the environment: an
/// installed app (and the IPC grant that comes with its origin) must not be
/// pointable at another server by an env var.
pub fn target_url() -> Url {
    let debug = cfg!(debug_assertions);
    let env_override = if debug {
        std::env::var(OVERRIDE_ENV_VAR).ok()
    } else {
        None
    };
    resolve_target_url(debug, env_override.as_deref())
}

/// Pure core of [`target_url`]. Returns an origin-only URL (no path, query or
/// credentials). An unusable override falls back to the build's default.
pub fn resolve_target_url(debug: bool, env_override: Option<&str>) -> Url {
    let default = if debug { DEBUG_DEFAULT_URL } else { PRODUCTION_URL };
    let requested = env_override
        .filter(|_| debug)
        .map(str::trim)
        .filter(|raw| !raw.is_empty());

    if let Some(raw) = requested {
        match parse_origin(raw) {
            Some(url) => return url,
            None => eprintln!("[vault] ignoring {OVERRIDE_ENV_VAR}={raw:?}: not an http(s) origin"),
        }
    }
    parse_origin(default).expect("built-in target URL is valid")
}

/// Reduces `raw` to its origin. `Url` serializes it with a trailing slash; use
/// `url.origin().ascii_serialization()` where the bare origin string is wanted.
fn parse_origin(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let usable = matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none();
    if !usable {
        return None;
    }
    Url::parse(&url.origin().ascii_serialization()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn origin(debug: bool, env: Option<&str>) -> String {
        resolve_target_url(debug, env).origin().ascii_serialization()
    }

    #[test]
    fn release_always_loads_production() {
        assert_eq!(origin(false, None), "https://vault.ems-place.com");
        assert_eq!(origin(false, Some("http://localhost:3000")), "https://vault.ems-place.com");
        assert_eq!(origin(false, Some("https://evil.example")), "https://vault.ems-place.com");
    }

    #[test]
    fn debug_defaults_to_the_dev_server() {
        assert_eq!(origin(true, None), "http://localhost:3000");
        assert_eq!(origin(true, Some("")), "http://localhost:3000");
        assert_eq!(origin(true, Some("   ")), "http://localhost:3000");
    }

    #[test]
    fn debug_honours_the_override() {
        assert_eq!(origin(true, Some("https://vault.ems-place.com")), "https://vault.ems-place.com");
        assert_eq!(origin(true, Some(" http://127.0.0.1:59999 ")), "http://127.0.0.1:59999");
    }

    #[test]
    fn override_is_reduced_to_its_origin() {
        let url = resolve_target_url(true, Some("https://vault.ems-place.com/workspace?x=1#y"));
        assert_eq!(url.as_str(), "https://vault.ems-place.com/");
    }

    #[test]
    fn unusable_overrides_fall_back() {
        for bad in [
            "not a url",
            "file:///C:/x",
            "javascript:alert(1)",
            "https://user:pw@vault.ems-place.com",
        ] {
            assert_eq!(origin(true, Some(bad)), "http://localhost:3000", "{bad}");
        }
    }
}
