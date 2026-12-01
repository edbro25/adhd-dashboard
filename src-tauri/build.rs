fn main() {
    // Declare the app's own commands so Tauri generates permissions for them (allow-open-dashboard, …).
    // The panel is served by the local dashboard server, which Tauri treats as a *remote* origin:
    // remote pages may only call commands a capability explicitly allows (see capabilities/default.json).
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["open_dashboard", "hide_panel", "refresh"])),
    )
    .expect("failed to run tauri build script");
}
