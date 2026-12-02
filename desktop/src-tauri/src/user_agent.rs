//! The desktop User-Agent: the webview's own default UA plus `VaultDesktop/<version>`.
//! It switches UI only; the server must never trust it for anything (plan §13).

pub fn with_desktop_suffix(default_ua: &str, version: &str) -> String {
    let suffix = format!("VaultDesktop/{version}");
    let base = default_ua.trim_end();
    if base.ends_with(&suffix) {
        base.to_owned()
    } else {
        format!("{base} {suffix}")
    }
}

/// Appends the suffix to the WebView2 default UA. Called right after the window
/// is built, while it still shows the local splash; the splash only reaches the
/// network after an `app_info` round trip through the same event loop, so this
/// runs before the first remote request. The setting then sticks for every
/// later navigation of this webview.
#[cfg(windows)]
pub fn apply<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    version: &str,
) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings2;
    use windows_core::{Interface, HSTRING, PWSTR};

    let version = version.to_owned();
    window.with_webview(move |webview| {
        // SAFETY: plain WebView2 COM calls on the UI thread, which is where
        // `with_webview` runs this closure; `take_pwstr` frees the returned string.
        let result = (|| -> windows_core::Result<()> {
            unsafe {
                let settings: ICoreWebView2Settings2 =
                    webview.controller().CoreWebView2()?.Settings()?.cast()?;
                let mut current = PWSTR::null();
                settings.UserAgent(&mut current)?;
                let current = webview2_com::take_pwstr(current);
                settings.SetUserAgent(&HSTRING::from(with_desktop_suffix(&current, &version)))
            }
        })();
        if let Err(err) = result {
            eprintln!("[vault] could not set the desktop User-Agent: {err}");
        }
    })
}

/// The User-Agent a webview currently sends (the main window's, suffix
/// included), for a window that must send the same one from its first
/// request. Must not be called on the main thread: it waits for it.
#[cfg(windows)]
pub fn read<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> Option<String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings2;
    use windows_core::{Interface, PWSTR};

    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| {
            // SAFETY: as in `apply`.
            let ua = unsafe {
                (|| -> windows_core::Result<String> {
                    let settings: ICoreWebView2Settings2 =
                        webview.controller().CoreWebView2()?.Settings()?.cast()?;
                    let mut current = PWSTR::null();
                    settings.UserAgent(&mut current)?;
                    Ok(webview2_com::take_pwstr(current))
                })()
            };
            let _ = tx.send(ua.ok());
        })
        .ok()?;
    rx.recv_timeout(std::time::Duration::from_secs(5)).ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    const EDGE: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0";

    #[test]
    fn appends_the_suffix_to_the_default_ua() {
        assert_eq!(with_desktop_suffix(EDGE, "0.1.0"), format!("{EDGE} VaultDesktop/0.1.0"));
    }

    #[test]
    fn is_idempotent() {
        let once = with_desktop_suffix(EDGE, "0.1.0");
        assert_eq!(with_desktop_suffix(&once, "0.1.0"), once);
    }
}
