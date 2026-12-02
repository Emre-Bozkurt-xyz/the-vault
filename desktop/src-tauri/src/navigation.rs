//! Where the main webview may go. Everything else leaves the app.

use tauri::Url;

/// The splash page's origin: Tauri serves bundled assets from this host on
/// Windows (with the default `useHttpsScheme: false`); `tauri://localhost` elsewhere.
#[cfg(windows)]
pub const LOCAL_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
pub const LOCAL_ORIGIN: &str = "tauri://localhost";

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Load it in the main webview.
    Allow,
    /// Cancel, and hand it to the system browser.
    OpenExternally,
    /// Cancel and drop it (non-web schemes, URLs carrying credentials).
    Block,
}

pub struct Guard {
    allowed: Vec<Url>,
}

impl Guard {
    pub fn new(target: Url) -> Self {
        // Sign-in pages (GitHub, Google) are not here on purpose: sign-in runs in
        // the system browser (plan §5) and comes back through the session
        // exchange, which is on the target origin.
        Self {
            allowed: vec![target, Url::parse(LOCAL_ORIGIN).expect("local origin is valid")],
        }
    }

    pub fn decide(&self, url: &Url) -> Decision {
        // `https://vault.ems-place.com@evil.example` is a classic phishing shape;
        // nothing legitimate in Vault links with userinfo, so do not even open it.
        if !url.username().is_empty() || url.password().is_some() {
            return Decision::Block;
        }
        // Origin equality covers scheme, exact host and port (default ports
        // normalized), so look-alike hosts and port changes never match.
        let origin = url.origin();
        if self.allowed.iter().any(|allowed| allowed.origin() == origin) {
            Decision::Allow
        } else if is_web_url(url) {
            Decision::OpenExternally
        } else {
            Decision::Block
        }
    }
}

/// Only http(s) URLs are ever handed to the system browser.
pub fn is_web_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROD: &str = "https://vault.ems-place.com/";

    fn decide(target: &str, url: &str) -> Decision {
        Guard::new(Url::parse(target).unwrap()).decide(&Url::parse(url).unwrap())
    }

    #[test]
    fn target_origin_is_allowed() {
        assert_eq!(decide(PROD, "https://vault.ems-place.com/workspace"), Decision::Allow);
        assert_eq!(decide(PROD, "https://vault.ems-place.com:443/login?x=1#a"), Decision::Allow);
        assert_eq!(decide(PROD, "https://VAULT.ems-place.com/"), Decision::Allow);
        assert_eq!(decide("http://localhost:3000/", "http://localhost:3000/workspace"), Decision::Allow);
    }

    #[test]
    fn splash_origin_is_allowed() {
        assert_eq!(decide(PROD, &format!("{LOCAL_ORIGIN}/index.html")), Decision::Allow);
    }

    #[test]
    fn the_session_exchange_stays_in_the_app() {
        let exchange = "https://vault.ems-place.com/api/desktop/session?code=v1.a.b&verifier=x";
        assert_eq!(decide(PROD, exchange), Decision::Allow);
        assert_eq!(
            decide("http://localhost:3000/", "http://localhost:3000/api/desktop/session?code=v1.a.b&verifier=x"),
            Decision::Allow
        );
    }

    #[test]
    fn sign_in_providers_open_in_the_browser() {
        assert_eq!(decide(PROD, "https://github.com/login/oauth/authorize?client_id=x"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "https://accounts.google.com/o/oauth2/v2/auth"), Decision::OpenExternally);
    }

    #[test]
    fn other_origins_open_externally() {
        assert_eq!(decide(PROD, "https://example.com/"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "http://vault.ems-place.com/"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "https://ems-place.com/"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "https://sub.vault.ems-place.com/"), Decision::OpenExternally);
        // The dev server is not allowed when the target is production.
        assert_eq!(decide(PROD, "http://localhost:3000/"), Decision::OpenExternally);
    }

    #[test]
    fn look_alike_hosts_are_not_the_target() {
        assert_eq!(decide(PROD, "https://vault.ems-place.com.evil.example/"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "https://vault-ems-place.com/"), Decision::OpenExternally);
        assert_eq!(decide(PROD, "https://vault.ems-place.co/"), Decision::OpenExternally);
    }

    #[test]
    fn port_mismatch_is_not_the_target() {
        assert_eq!(decide(PROD, "https://vault.ems-place.com:8443/"), Decision::OpenExternally);
        assert_eq!(decide("http://localhost:3000/", "http://localhost:3001/"), Decision::OpenExternally);
        assert_eq!(decide("http://localhost:3000/", "http://localhost/"), Decision::OpenExternally);
    }

    #[test]
    fn userinfo_tricks_are_blocked() {
        assert_eq!(decide(PROD, "https://vault.ems-place.com@evil.example/"), Decision::Block);
        assert_eq!(decide(PROD, "https://evil.example@vault.ems-place.com/"), Decision::Block);
        assert_eq!(decide(PROD, "https://user:pass@vault.ems-place.com/"), Decision::Block);
    }

    #[test]
    fn non_web_schemes_are_blocked() {
        for url in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "ms-settings:privacy",
            "mailto:someone@example.com",
            "vault://auth?code=x",
            "vault-dev://auth?code=x",
            "about:blank",
        ] {
            assert_eq!(decide(PROD, url), Decision::Block, "{url}");
        }
    }
}
