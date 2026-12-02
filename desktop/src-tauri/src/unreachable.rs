//! When the main window can't reach Vault, show the splash instead of a page
//! without a title bar (the window is frameless, so such a page cannot even be
//! moved or closed). Two cases, one destination:
//!
//! - **No connection at all** (Wi-Fi gone, DNS failure, refused): WebView2
//!   shows its own error page, where no script of ours runs. Caught here from
//!   `NavigationCompleted`, with the same classifier as the quick-capture popup.
//! - **A server error page Vault didn't render** (Cloudflare's 502 while the
//!   server or tunnel is down): caught by `desktop_marker.js` in the page.
//!
//! Both open `<local>/index.html?return=<path>`; the splash says Vault can't be
//! reached, retries every few seconds and goes back to that path once the
//! health check answers.

/// The splash URL that returns to `path` (path, query and fragment of a page on the target).
pub fn splash_url(local_origin: &str, path: &str) -> String {
    let mut url = tauri::Url::parse(&format!("{local_origin}/index.html")).expect("local origin is valid");
    url.query_pairs_mut().append_pair("return", path);
    url.to_string()
}

#[cfg(windows)]
pub fn install<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, target: tauri::Url) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2NavigationCompletedEventArgs2, COREWEBVIEW2_WEB_ERROR_STATUS,
    };
    use webview2_com::NavigationCompletedEventHandler;
    use windows_core::{Interface, BOOL, PWSTR};

    use crate::capture::hooks::{outcome, Outcome};
    use crate::navigation::LOCAL_ORIGIN;

    let result = window.with_webview(move |webview| {
        // SAFETY: WebView2 COM calls on the UI thread (where `with_webview` runs
        // this); the handler is owned by WebView2 once added.
        let result = (|| -> windows_core::Result<()> {
            unsafe {
                let core = webview.controller().CoreWebView2()?;
                let mut token = 0i64;
                core.add_NavigationCompleted(
                    &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                        let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                        let mut success = BOOL::default();
                        args.IsSuccess(&mut success)?;
                        let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                        args.WebErrorStatus(&mut status)?;
                        let mut http = 0i32;
                        if let Ok(args2) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                            args2.HttpStatusCode(&mut http)?;
                        }
                        let mut source = PWSTR::null();
                        sender.Source(&mut source)?;
                        let source = webview2_com::take_pwstr(source);
                        let Ok(url) = tauri::Url::parse(&source) else { return Ok(()) };
                        let on_target = url.origin() == target.origin();
                        if !on_target || outcome(success.as_bool(), status, http, on_target) != Outcome::Unreachable {
                            return Ok(());
                        }
                        let mut path = url.path().to_owned();
                        if let Some(query) = url.query() {
                            path.push('?');
                            path.push_str(query);
                        }
                        let splash = splash_url(LOCAL_ORIGIN, &path);
                        sender.Navigate(&windows_core::HSTRING::from(splash))?;
                        Ok(())
                    })),
                    &mut token,
                )?;
            }
            Ok(())
        })();
        if let Err(err) = result {
            eprintln!("[vault] could not hook the main webview's navigation errors: {err}");
        }
    });
    if let Err(err) = result {
        eprintln!("[vault] could not reach the main webview: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_to_the_failed_page() {
        assert_eq!(
            splash_url("http://tauri.localhost", "/docs/abc?mode=read"),
            "http://tauri.localhost/index.html?return=%2Fdocs%2Fabc%3Fmode%3Dread"
        );
    }
}
