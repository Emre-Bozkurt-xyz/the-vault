//! Downloads (plan §10, D6). Every download either window starts is saved
//! straight into the user's Downloads folder under a safe, unique name, with
//! no prompt and no WebView2 download flyout (wry marks the download handled
//! when the handler accepts it). The page hears `download-started` and
//! `download-finished`, and can ask for `download_reveal { id }`, which shows
//! a file saved this run in Explorer. The page never supplies a path: ids map
//! to paths in memory only.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, State, Url, Webview};

pub const STARTED_EVENT: &str = "download-started";
pub const FINISHED_EVENT: &str = "download-finished";

/// Longest file name the shell writes, in UTF-16 units (NTFS allows 255; the
/// rest is room for " (12)" and a sensible full path).
const MAX_NAME_UNITS: usize = 180;
const FALLBACK_NAME: &str = "download";

// ---------------------------------------------------------------------------
// Pure parts (unit-tested)
// ---------------------------------------------------------------------------

/// Device names Windows reserves whatever the extension ("nul.txt" is NUL).
const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
    "COM8", "COM9", "COM¹", "COM²", "COM³", "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6",
    "LPT7", "LPT8", "LPT9", "LPT¹", "LPT²", "LPT³", "CONIN$", "CONOUT$",
];

/// Splits "name.ext" at the last dot; a leading dot is part of the name.
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Longest prefix of `s` that fits in `units` UTF-16 units, on a char boundary.
fn truncate_utf16(s: &str, units: usize) -> &str {
    let mut used = 0;
    for (i, c) in s.char_indices() {
        used += c.len_utf16();
        if used > units {
            return &s[..i];
        }
    }
    s
}

/// Makes `raw` (a suggested name: WebView2's, from Content-Disposition, the
/// URL or the `download` attribute) safe as one Windows file name: only the
/// last path segment, no characters Windows forbids, no control characters,
/// no trailing dots or spaces, not a device name, at most `MAX_NAME_UNITS`
/// long (the extension kept when it is short), never empty.
pub fn sanitize_file_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let mut name: String = last
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            // Bidi overrides can make "exe.txt" display as "txt.exe".
            '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => '_',
            c => c,
        })
        .collect();
    name = name.trim().trim_end_matches(['.', ' ']).to_owned();
    if name.is_empty() {
        return FALLBACK_NAME.to_owned();
    }

    let stem_upper = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    if RESERVED.contains(&stem_upper.as_str()) {
        name.insert(0, '_');
    }

    if utf16_len(&name) > MAX_NAME_UNITS {
        let (stem, ext) = split_ext(&name);
        let keep_ext = utf16_len(ext) <= 16;
        let ext = if keep_ext { ext } else { "" };
        let room = MAX_NAME_UNITS - utf16_len(ext);
        let source = if keep_ext { stem } else { name.as_str() };
        let stem = truncate_utf16(source, room).trim_end_matches(['.', ' ']);
        let stem = if stem.is_empty() { FALLBACK_NAME } else { stem };
        name = format!("{stem}{ext}");
    }
    name
}

/// `dir/name`, or `dir/name (1).ext`, `(2)`, … for the first one `taken`
/// says is free. Gives up after 9 999 with a timestamped name.
pub fn unique_path(dir: &Path, name: &str, taken: impl Fn(&Path) -> bool) -> PathBuf {
    let first = dir.join(name);
    if !taken(&first) {
        return first;
    }
    let (stem, ext) = split_ext(name);
    for n in 1..10_000 {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !taken(&candidate) {
            return candidate;
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    dir.join(format!("{stem} ({stamp}){ext}"))
}

/// The name to start from: WebView2's suggestion (it already reflects
/// Content-Disposition and the `download` attribute), else the URL's last
/// path segment.
pub fn suggested_name(default_destination: &Path, url: &Url) -> String {
    if let Some(name) = default_destination.file_name().and_then(|n| n.to_str()) {
        if !name.trim().is_empty() {
            return name.to_owned();
        }
    }
    url.path_segments()
        .and_then(|mut s| s.next_back())
        .filter(|s| !s.is_empty())
        .map(percent_decode)
        .unwrap_or_else(|| FALLBACK_NAME.to_owned())
}

fn percent_decode(s: &str) -> String {
    fn hex(b: u8) -> Option<u8> {
        (b as char).to_digit(16).map(|d| d as u8)
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(hi << 4 | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------------------------------------------------------------------
// App wiring
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub id: String,
    pub file_name: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub id: String,
    pub file_name: String,
    pub success: bool,
}

struct Pending {
    id: String,
    url: String,
    path: PathBuf,
}

#[derive(Default)]
struct Inner {
    next_id: u64,
    /// Downloads in flight, oldest first.
    pending: Vec<Pending>,
    /// Paths handed out to downloads in flight, so two at once never get the same name.
    reserved: HashSet<PathBuf>,
    /// Finished downloads of this run: id -> where the file is.
    saved: HashMap<String, PathBuf>,
}

#[derive(Default)]
pub struct Downloads(Mutex<Inner>);

impl Downloads {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Picks the destination for a new download and records it.
    fn begin(&self, dir: &Path, name: &str, url: &Url) -> (String, PathBuf) {
        let mut inner = self.lock();
        let path = unique_path(dir, &sanitize_file_name(name), |p| {
            inner.reserved.contains(p) || p.exists()
        });
        inner.next_id += 1;
        let id = inner.next_id.to_string();
        inner.reserved.insert(path.clone());
        inner.pending.push(Pending {
            id: id.clone(),
            url: url.as_str().to_owned(),
            path: path.clone(),
        });
        (id, path)
    }

    /// Matches a finished download to its start: by path when WebView2 gives
    /// one (success), else the oldest pending download of that URL.
    fn finish(&self, url: &Url, path: Option<&Path>, success: bool) -> Option<(String, PathBuf)> {
        let mut inner = self.lock();
        let index = path
            .and_then(|p| inner.pending.iter().position(|d| same_path(&d.path, p)))
            .or_else(|| inner.pending.iter().position(|d| d.url == url.as_str()))?;
        let pending = inner.pending.remove(index);
        inner.reserved.remove(&pending.path);
        let final_path = path.map(Path::to_path_buf).unwrap_or(pending.path);
        if success {
            inner.saved.insert(pending.id.clone(), final_path.clone());
        }
        Some((pending.id, final_path))
    }

    fn saved(&self, id: &str) -> Option<PathBuf> {
        self.lock().saved.get(id).cloned()
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    a == b || a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The `on_download` hook for a window: accept every download, into Downloads.
pub fn handle<R: Runtime>(webview: Webview<R>, event: DownloadEvent<'_>) -> bool {
    let app = webview.app_handle();
    let downloads = app.state::<Downloads>();
    let target = EventTarget::webview_window(webview.label());
    match event {
        DownloadEvent::Requested { url, destination } => {
            let Some(dir) = downloads_dir(app, destination) else {
                eprintln!("[vault] no Downloads folder; download cancelled");
                return false;
            };
            let name = suggested_name(destination, &url);
            let (id, path) = downloads.begin(&dir, &name, &url);
            *destination = path.clone();
            debug_log(&format!("download {id} started -> {}", path.display()));
            let payload = Started {
                id,
                file_name: file_name_of(&path),
            };
            if let Err(err) = app.emit_to(target, STARTED_EVENT, payload) {
                eprintln!("[vault] could not emit {STARTED_EVENT}: {err}");
            }
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            let Some((id, final_path)) = downloads.finish(&url, path.as_deref(), success) else {
                return true;
            };
            debug_log(&format!("download {id} finished, success={success}"));
            let payload = Finished {
                id,
                file_name: file_name_of(&final_path),
                success,
            };
            if let Err(err) = app.emit_to(target, FINISHED_EVENT, payload) {
                eprintln!("[vault] could not emit {FINISHED_EVENT}: {err}");
            }
            true
        }
        _ => true,
    }
}

/// The user's Downloads folder; else the folder WebView2 suggested.
fn downloads_dir<R: Runtime>(app: &AppHandle<R>, default_destination: &Path) -> Option<PathBuf> {
    app.path()
        .download_dir()
        .ok()
        .or_else(|| default_destination.parent().map(Path::to_path_buf))
        .filter(|dir| dir.is_absolute())
}

/// Shows a file downloaded this run in Explorer, selected. Unknown ids (and
/// files deleted since) do nothing.
#[tauri::command]
pub fn download_reveal(downloads: State<'_, Downloads>, id: String) {
    let Some(path) = downloads.saved(&id) else {
        debug_log("download_reveal: unknown id");
        return;
    };
    if !path.exists() {
        debug_log("download_reveal: the file is gone");
        return;
    }
    #[cfg(windows)]
    std::thread::spawn(move || reveal::show_in_explorer(&path));
}

fn debug_log(_message: &str) {
    #[cfg(debug_assertions)]
    eprintln!("[vault] {_message}");
}

#[cfg(windows)]
mod reveal {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows_sys::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows_sys::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

    /// Opens the file's folder in Explorer with the file selected (the shell
    /// API, not `explorer.exe /select,`, so no command line is ever built).
    pub fn show_in_explorer(path: &Path) {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        // SAFETY: COM is initialized for this (new) thread and uninitialized
        // at the end; the PIDL is freed after use; `wide` outlives the calls.
        unsafe {
            let init = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
            let pidl = ILCreateFromPathW(wide.as_ptr());
            if pidl.is_null() {
                eprintln!("[vault] could not resolve the downloaded file for Explorer");
            } else {
                let hr = SHOpenFolderAndSelectItems(pidl, 0, std::ptr::null(), 0);
                if hr < 0 {
                    eprintln!("[vault] could not open Explorer (0x{hr:08X})");
                }
                ILFree(pidl);
            }
            if init >= 0 {
                CoUninitialize();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_names_are_kept() {
        for name in ["report.pdf", "My Notes.md", "archive.tar.gz", ".gitignore", "日本語のメモ.txt", "a (1).txt"] {
            assert_eq!(sanitize_file_name(name), name);
        }
    }

    #[test]
    fn paths_and_traversal_are_stripped() {
        assert_eq!(sanitize_file_name("../../Windows/System32/evil.dll"), "evil.dll");
        assert_eq!(sanitize_file_name("..\\..\\boot.ini"), "boot.ini");
        assert_eq!(sanitize_file_name("C:\\Users\\x\\a.txt"), "a.txt");
        assert_eq!(sanitize_file_name("dir/"), "download");
        assert_eq!(sanitize_file_name(".."), "download");
        assert_eq!(sanitize_file_name("."), "download");
        assert_eq!(sanitize_file_name("..."), "download");
        assert_eq!(sanitize_file_name(""), "download");
        assert_eq!(sanitize_file_name("   "), "download");
    }

    #[test]
    fn forbidden_characters_are_replaced() {
        assert_eq!(sanitize_file_name("a<b>c:d\"e|f?g*h.txt"), "a_b_c_d_e_f_g_h.txt");
        assert_eq!(sanitize_file_name("tab\there\u{0}.txt"), "tab_here_.txt");
        assert_eq!(sanitize_file_name("C:evil.txt"), "C_evil.txt");
        assert_eq!(sanitize_file_name("file.txt:stream"), "file.txt_stream");
        assert_eq!(sanitize_file_name("inv\u{202E}txt.exe"), "inv_txt.exe");
    }

    #[test]
    fn trailing_dots_and_spaces_are_removed() {
        assert_eq!(sanitize_file_name("name.txt. . "), "name.txt");
        assert_eq!(sanitize_file_name("  spaced  "), "spaced");
        assert_eq!(sanitize_file_name("dots..."), "dots");
    }

    #[test]
    fn reserved_device_names_are_prefixed() {
        for (raw, safe) in [
            ("CON", "_CON"),
            ("nul.txt", "_nul.txt"),
            ("Com1.tar.gz", "_Com1.tar.gz"),
            ("lpt9", "_lpt9"),
            ("AUX .md", "_AUX .md"),
            ("COM¹.txt", "_COM¹.txt"),
        ] {
            assert_eq!(sanitize_file_name(raw), safe, "{raw}");
        }
        for fine in ["CONSOLE.txt", "nullable.md", "COM10", "auxiliary"] {
            assert_eq!(sanitize_file_name(fine), fine);
        }
    }

    #[test]
    fn long_names_are_capped_keeping_the_extension() {
        let long = format!("{}.pdf", "a".repeat(300));
        let safe = sanitize_file_name(&long);
        assert_eq!(utf16_len(&safe), MAX_NAME_UNITS);
        assert!(safe.ends_with(".pdf"));

        let emoji = format!("{}.md", "😀".repeat(200));
        let safe = sanitize_file_name(&emoji);
        assert!(utf16_len(&safe) <= MAX_NAME_UNITS);
        assert!(safe.ends_with(".md"));

        let long_ext = format!("x.{}", "e".repeat(300));
        assert_eq!(utf16_len(&sanitize_file_name(&long_ext)), MAX_NAME_UNITS);
    }

    #[test]
    fn unique_names_count_up() {
        let dir = Path::new("C:\\Downloads");
        let taken: HashSet<PathBuf> = ["a.txt", "a (1).txt", "noext", ".env"]
            .iter()
            .map(|n| dir.join(n))
            .collect();
        let check = |p: &Path| taken.contains(p);
        assert_eq!(unique_path(dir, "b.txt", check), dir.join("b.txt"));
        assert_eq!(unique_path(dir, "a.txt", check), dir.join("a (2).txt"));
        assert_eq!(unique_path(dir, "noext", check), dir.join("noext (1)"));
        assert_eq!(unique_path(dir, ".env", check), dir.join(".env (1)"));
        assert_eq!(unique_path(dir, "x.tar.gz", |p| p == dir.join("x.tar.gz")), dir.join("x.tar (1).gz"));
    }

    #[test]
    fn suggested_name_prefers_webview2() {
        let url = Url::parse("http://localhost:3000/files/My%20File.pdf?x=1").unwrap();
        assert_eq!(suggested_name(Path::new("C:\\Users\\u\\Downloads\\report.pdf"), &url), "report.pdf");
        assert_eq!(suggested_name(Path::new(""), &url), "My File.pdf");
        let root = Url::parse("http://localhost:3000/").unwrap();
        assert_eq!(suggested_name(Path::new(""), &root), "download");
        let blob = Url::parse("blob:http://localhost:3000/0b5c-11").unwrap();
        // Opaque URLs have no segments; WebView2 always suggests a name for them anyway.
        assert_eq!(suggested_name(Path::new(""), &blob), "download");
    }

    #[test]
    fn concurrent_downloads_get_distinct_names_and_ids() {
        let downloads = Downloads::default();
        let dir = std::env::temp_dir().join(format!("vault-dl-test-{}", std::process::id()));
        let url = Url::parse("http://localhost:3000/a.txt").unwrap();
        let (id1, p1) = downloads.begin(&dir, "a.txt", &url);
        let (id2, p2) = downloads.begin(&dir, "a.txt", &url);
        assert_ne!(id1, id2);
        assert_eq!(p1, dir.join("a.txt"));
        assert_eq!(p2, dir.join("a (1).txt"));

        // A failure has no path: the oldest pending download of that URL.
        assert_eq!(downloads.finish(&url, None, false), Some((id1.clone(), p1.clone())));
        assert_eq!(downloads.saved(&id1), None, "failed downloads cannot be revealed");
        // Success comes with the path.
        assert_eq!(downloads.finish(&url, Some(&p2), true), Some((id2.clone(), p2.clone())));
        assert_eq!(downloads.saved(&id2), Some(p2));
        assert_eq!(downloads.finish(&url, None, true), None, "nothing pending");

        // A finished name is free again for the next download (the file does not exist here).
        let (_, p3) = downloads.begin(&dir, "a.txt", &url);
        assert_eq!(p3, dir.join("a.txt"));
    }
}
