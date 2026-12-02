//! Sign-in through the system browser (plan §5, D8).
//!
//! `sign_in_start` makes a PKCE verifier and a state, keeps them in memory and
//! opens `{target}/desktop/connect` in the browser. The browser comes back with
//! `{scheme}://auth?code=…&state=…`, which Windows delivers as the argument of
//! a second launch; the single-instance plugin forwards it here. On a matching
//! state the main webview goes to `{target}/api/desktop/session?code=…&verifier=…`,
//! where the server checks S256(verifier) against the challenge it bound the
//! code to. The verifier never leaves this process except in that one request
//! to the target origin, so a code intercepted by another program that claims
//! the scheme is useless.
//!
//! Neither the verifier nor the code is ever logged or emitted as an event.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Runtime, State, Url};
use tauri_plugin_opener::OpenerExt;

use crate::Target;

/// The deep-link scheme. Debug builds use their own so they can run next to an
/// installed release app (each registers its scheme to its own exe). Must match
/// `plugins.deep-link` in `tauri.conf.json` / `tauri.dev.conf.json` (tested).
pub const SCHEME: &str = if cfg!(debug_assertions) {
    "vault-dev"
} else {
    "vault"
};

/// How long a started sign-in may wait for the browser to come back.
pub const ATTEMPT_TTL: Duration = Duration::from_secs(10 * 60);

/// base64url-no-pad of 32 bytes.
const SECRET_LEN: usize = 43;
/// A `v1.<payload>.<sig>` code is a few hundred characters; anything far
/// larger is not one.
const MAX_CODE_LEN: usize = 2048;
/// Upper bound on the whole link before any parsing.
const MAX_LINK_LEN: usize = 4096;

// ---------------------------------------------------------------------------
// Pure parts (unit-tested)
// ---------------------------------------------------------------------------

/// 32 bytes from the OS CSPRNG as base64url without padding (43 characters).
pub fn random_secret() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// The PKCE S256 challenge: base64url-no-pad(SHA-256(ASCII(verifier))), RFC 7636 §4.2.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// `{target}/desktop/connect?challenge=…&state=…&scheme=…`
pub fn connect_url(target: &Url, challenge: &str, state: &str, scheme: &str) -> Url {
    let mut url = target.join("/desktop/connect").expect("static path joins");
    url.query_pairs_mut()
        .append_pair("challenge", challenge)
        .append_pair("state", state)
        .append_pair("scheme", scheme);
    url
}

/// `{target}/api/desktop/session?code=…&verifier=…`
pub fn exchange_url(target: &Url, code: &str, verifier: &str) -> Url {
    let mut url = target.join("/api/desktop/session").expect("static path joins");
    url.query_pairs_mut()
        .append_pair("code", code)
        .append_pair("verifier", verifier);
    url
}

#[derive(Debug, PartialEq, Eq)]
pub struct AuthLink {
    pub code: String,
    pub state: String,
}

/// Parses `{scheme}://auth?code=…&state=…` strictly, from the raw argument
/// (not a normalized URL): host `auth` (a trailing `/` tolerated), exactly the
/// two parameters once each in either order, no fragment, no percent-encoding,
/// `state` a 43-character base64url string and `code` a `v1.<b64url>.<b64url>`
/// token of bounded length. Anything else is `None`.
pub fn parse_auth_link(raw: &str, scheme: &str) -> Option<AuthLink> {
    if raw.len() > MAX_LINK_LEN || !raw.is_ascii() {
        return None;
    }
    let (link_scheme, rest) = raw.split_once("://")?;
    if !link_scheme.eq_ignore_ascii_case(scheme) {
        return None;
    }
    let (target, query) = rest.split_once('?')?;
    if target != "auth" && target != "auth/" {
        return None;
    }

    let mut code = None;
    let mut state = None;
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=')?;
        let slot = match name {
            "code" => &mut code,
            "state" => &mut state,
            _ => return None,
        };
        if slot.replace(value).is_some() {
            return None; // duplicated
        }
    }
    let (code, state) = (code?, state?);
    if !is_valid_state(state) || !is_valid_code(code) {
        return None;
    }
    Some(AuthLink {
        code: code.to_owned(),
        state: state.to_owned(),
    })
}

fn is_base64url(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_valid_state(state: &str) -> bool {
    state.len() == SECRET_LEN && is_base64url(state)
}

fn is_valid_code(code: &str) -> bool {
    if code.len() > MAX_CODE_LEN {
        return false;
    }
    let mut parts = code.split('.');
    matches!(
        (parts.next(), parts.next(), parts.next(), parts.next()),
        (Some("v1"), Some(payload), Some(sig), None) if is_base64url(payload) && is_base64url(sig)
    )
}

/// Equal-length comparison that does not stop at the first differing byte.
/// Lengths are public (both sides are 43 characters when well-formed).
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let diff = a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y));
    std::hint::black_box(diff) == 0
}

/// A started sign-in waiting for the browser.
pub struct Attempt {
    verifier: String,
    state: String,
    started: Instant,
}

impl Attempt {
    pub fn new(verifier: String, state: String, started: Instant) -> Self {
        Self {
            verifier,
            state,
            started,
        }
    }

    fn expired(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.started) >= ATTEMPT_TTL
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum LinkOutcome {
    /// The state matched a live attempt, which is now consumed.
    Exchange { verifier: String },
    NoAttempt,
    /// The attempt timed out; it is dropped.
    Expired,
    /// Wrong state. The attempt stays, so a stray or hostile link cannot
    /// cancel the user's real sign-in.
    Mismatch,
}

/// At most one pending attempt; a new start replaces it.
#[derive(Default)]
pub struct SignIn(Mutex<Option<Attempt>>);

impl SignIn {
    pub fn begin(&self, attempt: Attempt) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(attempt);
    }

    pub fn complete(&self, state: &str, now: Instant) -> LinkOutcome {
        let mut pending = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let Some(attempt) = pending.as_ref() else {
            return LinkOutcome::NoAttempt;
        };
        if attempt.expired(now) {
            *pending = None;
            return LinkOutcome::Expired;
        }
        if !constant_time_eq(attempt.state.as_bytes(), state.as_bytes()) {
            return LinkOutcome::Mismatch;
        }
        let attempt = pending.take().expect("checked above");
        LinkOutcome::Exchange {
            verifier: attempt.verifier,
        }
    }
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

/// Starts a browser sign-in. Resolves with nothing; rejects only if the OS
/// random source or the system browser fails.
#[tauri::command]
pub fn sign_in_start<R: Runtime>(
    app: AppHandle<R>,
    target: State<'_, Target>,
    sign_in: State<'_, SignIn>,
) -> Result<(), String> {
    let secret = || random_secret().map_err(|err| format!("no secure random source: {err}"));
    let verifier = secret()?;
    let state = secret()?;
    let url = connect_url(&target.0, &challenge_for(&verifier), &state, SCHEME);
    sign_in.begin(Attempt::new(verifier, state, Instant::now()));

    // The integration test reads this line; it holds no secret (the challenge
    // is public by design, the state is single-use). Release builds never print it.
    #[cfg(debug_assertions)]
    eprintln!("[vault] sign-in connect URL: {url}");

    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|err| format!("could not open the browser: {err}"))
}

/// The single-instance callback's arguments (`argv[0]` is the exe). A deep
/// link is the one and only argument, as registered (`"exe" "%1"`).
pub fn handle_second_instance<R: Runtime>(app: &AppHandle<R>, argv: &[String]) {
    if let [_, arg] = argv {
        if starts_with_scheme(arg) {
            handle_link(app, arg);
        }
    }
    // A login launch (`--hidden`) finding the app already running changes nothing.
    if crate::startup::wants_hidden(argv.get(1..).unwrap_or_default()) {
        return;
    }
    crate::window_controls::focus_main_window(app);
}

fn starts_with_scheme(arg: &str) -> bool {
    arg.len() > SCHEME.len()
        && arg.as_bytes()[SCHEME.len()] == b':'
        && arg[..SCHEME.len()].eq_ignore_ascii_case(SCHEME)
}

fn handle_link<R: Runtime>(app: &AppHandle<R>, raw: &str) {
    let Some(link) = parse_auth_link(raw, SCHEME) else {
        debug_log("ignored a malformed sign-in link");
        return;
    };
    let sign_in = app.state::<SignIn>();
    match sign_in.complete(&link.state, Instant::now()) {
        LinkOutcome::Exchange { verifier } => {
            let target = &app.state::<Target>().0;
            let url = exchange_url(target, &link.code, &verifier);
            debug_log("sign-in link accepted; exchanging the code");
            if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
                if let Err(err) = window.navigate(url) {
                    eprintln!("[vault] could not open the session exchange: {err}");
                }
            }
        }
        LinkOutcome::NoAttempt => debug_log("ignored a sign-in link: no sign-in in progress"),
        LinkOutcome::Expired => debug_log("ignored a sign-in link: the sign-in expired"),
        LinkOutcome::Mismatch => debug_log("ignored a sign-in link: state mismatch"),
    }
}

fn debug_log(_message: &str) {
    #[cfg(debug_assertions)]
    eprintln!("[vault] {_message}");
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"; // 43
    const CODE: &str = "v1.eyJqdGkiOiJ4In0.c2lnbmF0dXJl-_";

    fn link(query: &str) -> String {
        format!("vault://auth?{query}")
    }

    fn ok(code: &str, state: &str) -> Option<AuthLink> {
        Some(AuthLink {
            code: code.into(),
            state: state.into(),
        })
    }

    // -- PKCE ------------------------------------------------------------------

    #[test]
    fn challenge_matches_rfc7636_appendix_b() {
        assert_eq!(
            challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn secrets_are_43_char_base64url_and_distinct() {
        let a = random_secret().unwrap();
        let b = random_secret().unwrap();
        assert_eq!(a.len(), 43);
        assert!(is_valid_state(&a), "{a}");
        assert_ne!(a, b);
        assert_eq!(challenge_for(&a).len(), 43);
    }

    // -- URLs ------------------------------------------------------------------

    #[test]
    fn connect_url_shape() {
        let target = Url::parse("https://vault.ems-place.com/").unwrap();
        let url = connect_url(&target, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", STATE, "vault");
        assert_eq!(
            url.as_str(),
            format!("https://vault.ems-place.com/desktop/connect?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state={STATE}&scheme=vault")
        );
        let dev = Url::parse("http://localhost:3000/").unwrap();
        assert_eq!(
            connect_url(&dev, "c", "s", "vault-dev").as_str(),
            "http://localhost:3000/desktop/connect?challenge=c&state=s&scheme=vault-dev"
        );
    }

    #[test]
    fn exchange_url_shape_and_encoding() {
        let target = Url::parse("https://vault.ems-place.com/").unwrap();
        assert_eq!(
            exchange_url(&target, CODE, "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").as_str(),
            format!("https://vault.ems-place.com/api/desktop/session?code={CODE}&verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        );
        // Values are always encoded, should they ever contain reserved characters.
        let url = exchange_url(&target, "a&b=c#d", "x y+z");
        assert_eq!(url.query(), Some("code=a%26b%3Dc%23d&verifier=x+y%2Bz"));
        assert_eq!(url.fragment(), None);
    }

    // -- Deep-link parsing -----------------------------------------------------

    #[test]
    fn parses_a_valid_link() {
        assert_eq!(parse_auth_link(&link(&format!("code={CODE}&state={STATE}")), "vault"), ok(CODE, STATE));
        // Either order, scheme case-insensitive, trailing slash after the host.
        assert_eq!(parse_auth_link(&link(&format!("state={STATE}&code={CODE}")), "vault"), ok(CODE, STATE));
        assert_eq!(
            parse_auth_link(&format!("VAULT://auth?code={CODE}&state={STATE}"), "vault"),
            ok(CODE, STATE)
        );
        assert_eq!(
            parse_auth_link(&format!("vault://auth/?code={CODE}&state={STATE}"), "vault"),
            ok(CODE, STATE)
        );
        assert_eq!(
            parse_auth_link(&format!("vault-dev://auth?code={CODE}&state={STATE}"), "vault-dev"),
            ok(CODE, STATE)
        );
    }

    #[test]
    fn rejects_other_schemes() {
        let q = format!("code={CODE}&state={STATE}");
        for raw in [
            format!("vault-dev://auth?{q}"),
            format!("https://auth?{q}"),
            format!("vaultx://auth?{q}"),
            format!("vault:auth?{q}"),
            format!("vault:/auth?{q}"),
        ] {
            assert_eq!(parse_auth_link(&raw, "vault"), None, "{raw}");
        }
        assert_eq!(parse_auth_link(&format!("vault://auth?{q}"), "vault-dev"), None);
    }

    #[test]
    fn rejects_other_hosts_and_paths() {
        let q = format!("code={CODE}&state={STATE}");
        for raw in [
            format!("vault://AUTH?{q}"),
            format!("vault://auth2?{q}"),
            format!("vault://evil?{q}"),
            format!("vault://auth/x?{q}"),
            format!("vault://auth//?{q}"),
            format!("vault:///auth?{q}"),
            format!("vault://user@auth?{q}"),
            format!("vault://auth:80?{q}"),
            format!("vault://?{q}"),
            "vault://auth".to_string(),
            "vault://auth?".to_string(),
        ] {
            assert_eq!(parse_auth_link(&raw, "vault"), None, "{raw}");
        }
    }

    #[test]
    fn rejects_extra_missing_and_duplicated_parameters() {
        for query in [
            format!("code={CODE}"),
            format!("state={STATE}"),
            format!("code={CODE}&state={STATE}&x=1"),
            format!("code={CODE}&state={STATE}&"),
            format!("&code={CODE}&state={STATE}"),
            format!("code={CODE}&code={CODE}&state={STATE}"),
            format!("code={CODE}&state={STATE}&state={STATE}"),
            format!("code={CODE}&state"),
            format!("code={CODE}&State={STATE}"),
            format!("code={CODE};state={STATE}"),
            format!("code={CODE}&state={STATE}#frag"),
        ] {
            assert_eq!(parse_auth_link(&link(&query), "vault"), None, "{query}");
        }
    }

    #[test]
    fn rejects_oversize_values() {
        let long_code = format!("v1.{}.sig", "a".repeat(MAX_CODE_LEN));
        assert_eq!(parse_auth_link(&link(&format!("code={long_code}&state={STATE}")), "vault"), None);
        let at_limit = format!("v1.{}.sig", "a".repeat(MAX_CODE_LEN - 7));
        assert_eq!(at_limit.len(), MAX_CODE_LEN);
        assert!(parse_auth_link(&link(&format!("code={at_limit}&state={STATE}")), "vault").is_some());
        let long_state = format!("{STATE}A");
        assert_eq!(parse_auth_link(&link(&format!("code={CODE}&state={long_state}")), "vault"), None);
        assert_eq!(parse_auth_link(&link(&format!("code={CODE}&state={}", &STATE[1..])), "vault"), None);
        let huge = format!("vault://auth?code={CODE}&state={STATE}{}", "&".repeat(MAX_LINK_LEN));
        assert_eq!(parse_auth_link(&huge, "vault"), None);
    }

    #[test]
    fn rejects_bad_characters() {
        for code in [
            "v1.abc.d%2Fe",
            "v1.abc.d+e",
            "v1.abc.d/e",
            "v1.abc.d=",
            "v1.abc.d e",
            "v1.abc.dé",
            "v1.abc.d\"e",
            "v1.abc.d<e",
            "v2.abc.def",
            "v1.abc",
            "v1.abc.def.ghi",
            "v1..def",
            "v1.abc.",
            "",
        ] {
            assert_eq!(parse_auth_link(&link(&format!("code={code}&state={STATE}")), "vault"), None, "{code}");
        }
        let bad_state = format!("{}%", &STATE[1..]);
        assert_eq!(parse_auth_link(&link(&format!("code={CODE}&state={bad_state}")), "vault"), None);
        let dotted_state = format!("{}.", &STATE[1..]);
        assert_eq!(parse_auth_link(&link(&format!("code={CODE}&state={dotted_state}")), "vault"), None);
    }

    // -- Pending attempt -------------------------------------------------------

    fn started(at: Instant) -> SignIn {
        let sign_in = SignIn::default();
        sign_in.begin(Attempt::new("the-verifier".into(), STATE.into(), at));
        sign_in
    }

    #[test]
    fn matching_state_consumes_the_attempt() {
        let t0 = Instant::now();
        let sign_in = started(t0);
        assert_eq!(
            sign_in.complete(STATE, t0 + Duration::from_secs(5)),
            LinkOutcome::Exchange {
                verifier: "the-verifier".into()
            }
        );
        // Single use: a replayed link finds nothing.
        assert_eq!(sign_in.complete(STATE, t0 + Duration::from_secs(6)), LinkOutcome::NoAttempt);
    }

    #[test]
    fn no_attempt_is_reported() {
        assert_eq!(SignIn::default().complete(STATE, Instant::now()), LinkOutcome::NoAttempt);
    }

    #[test]
    fn mismatch_keeps_the_attempt() {
        let t0 = Instant::now();
        let sign_in = started(t0);
        let other = format!("B{}", &STATE[1..]);
        assert_eq!(sign_in.complete(&other, t0), LinkOutcome::Mismatch);
        assert_eq!(sign_in.complete("short", t0), LinkOutcome::Mismatch);
        assert!(matches!(sign_in.complete(STATE, t0), LinkOutcome::Exchange { .. }));
    }

    #[test]
    fn attempts_expire_after_ten_minutes() {
        let t0 = Instant::now();
        let just_in_time = t0 + ATTEMPT_TTL - Duration::from_millis(1);
        assert!(matches!(started(t0).complete(STATE, just_in_time), LinkOutcome::Exchange { .. }));

        let sign_in = started(t0);
        assert_eq!(sign_in.complete(STATE, t0 + ATTEMPT_TTL), LinkOutcome::Expired);
        assert_eq!(sign_in.complete(STATE, t0 + ATTEMPT_TTL), LinkOutcome::NoAttempt);
    }

    #[test]
    fn a_new_start_replaces_the_old_attempt() {
        let t0 = Instant::now();
        let sign_in = started(t0);
        let second = format!("C{}", &STATE[1..]);
        sign_in.begin(Attempt::new("second-verifier".into(), second.clone(), t0));
        assert_eq!(sign_in.complete(STATE, t0), LinkOutcome::Mismatch);
        assert_eq!(
            sign_in.complete(&second, t0),
            LinkOutcome::Exchange {
                verifier: "second-verifier".into()
            }
        );
    }

    #[test]
    fn constant_time_eq_basics() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
        assert!(constant_time_eq(b"", b""));
    }

    #[test]
    fn scheme_prefix_detection() {
        assert!(starts_with_scheme(&format!("{SCHEME}://auth?x")));
        assert!(starts_with_scheme(&format!("{}://auth", SCHEME.to_uppercase())));
        assert!(!starts_with_scheme("--flag"));
        assert!(!starts_with_scheme(SCHEME));
        assert!(!starts_with_scheme(&format!("{SCHEME}x://auth")));
    }
}
