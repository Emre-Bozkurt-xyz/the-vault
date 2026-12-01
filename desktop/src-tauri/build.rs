fn main() {
    // Declaring the app's commands makes each one need an explicit permission
    // (`allow-app-info`), so a capability has to grant it; nothing is open by default.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["app_info"])),
    )
    .expect("failed to run tauri-build");
}
