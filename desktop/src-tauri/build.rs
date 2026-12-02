fn main() {
    // Declaring the app's commands makes each one need an explicit permission
    // (`allow-<command>`), so a capability has to grant it; nothing is open by default.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "app_info",
            "sign_in_start",
            "window_minimize",
            "window_toggle_maximize",
            "window_close",
            "window_snap_layouts",
            "window_state",
            "window_set_frame_color",
            "settings_get",
            "settings_set",
            "download_reveal",
            "update_check",
            "update_install",
            "capture_hide",
            "capture_done",
            "capture_open_main",
        ]),
    ))
    .expect("failed to run tauri-build");
}
