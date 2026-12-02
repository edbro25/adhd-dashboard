// The full dashboard in its own window, like any Mac app. While it's open the app has a Dock icon, app menu and
// ⌘Tab entry; closing it (⌘W) goes back to menu bar only, and timers keep running.
use std::path::{Path, PathBuf};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

const MAIN: &str = "main";

/// Show the dashboard window, creating it if needed.
pub fn open(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(panel) = handle.get_webview_window(crate::PANEL) {
            let _ = panel.hide();
        }
        #[cfg(target_os = "macos")]
        let _ = handle.set_activation_policy(tauri::ActivationPolicy::Regular);
        if let Some(win) = handle.get_webview_window(MAIN) {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        } else if let Err(e) = create(&handle) {
            crate::server::log_line(&format!("[desktop] couldn't open the window: {e}"));
        }
    });
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let (nav, popup) = (app.clone(), app.clone());
    // dashboard.html waits for the local server, then goes to it.
    let win = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("dashboard.html".into()))
        .title("ADHD Dashboard")
        .inner_size(1280.0, 860.0)
        .min_inner_size(420.0, 560.0)
        .center()
        // Only our own pages load in the window. Everything else, including Google sign-in (which Google refuses inside
        // app windows), opens in the default browser.
        .on_navigation(move |url| is_ours(url) || { open_external(&nav, url); false })
        .on_new_window(move |url, _| {
            open_external(&popup, &url);
            NewWindowResponse::Deny
        })
        .on_download(|webview, event| {
            if let DownloadEvent::Requested { destination, .. } = event {
                let Ok(dir) = webview.path().download_dir() else { return false };
                let name = destination.file_name().map(PathBuf::from).unwrap_or_else(|| "adhd-dashboard.json".into());
                *destination = free_path(&dir, &name);
            }
            true
        })
        .on_page_load(|_, p| {
            if matches!(p.event(), PageLoadEvent::Finished) && p.url().scheme() == "http" {
                crate::server::log_line("[desktop] dashboard window loaded");
            }
        })
        .build()?;
    let handle = app.clone();
    win.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            #[cfg(target_os = "macos")]
            let _ = handle.set_activation_policy(tauri::ActivationPolicy::Accessory);
        }
    });
    win.set_focus()
}

fn is_ours(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" => true,
        "http" => matches!(url.host_str(), Some("127.0.0.1" | "localhost")) && url.port() == Some(3000),
        _ => false,
    }
}

fn open_external(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// `name` in `dir`, or "name (2)", "name (3)"… so a download never overwrites a file.
fn free_path(dir: &Path, name: &Path) -> PathBuf {
    let stem = name.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut path = dir.join(name);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_local_dashboard_stays_in_the_window() {
        let ours = |u: &str| is_ours(&Url::parse(u).unwrap());
        assert!(ours("http://127.0.0.1:3000/tasks") && ours("http://localhost:3000/") && ours("tauri://localhost/dashboard.html"));
        assert!(!ours("https://accounts.google.com/o/oauth2/v2/auth"));
        assert!(!ours("http://127.0.0.1:8080/") && !ours("http://localhost.evil.com:3000/") && !ours("file:///etc/passwd"));
    }

    #[test]
    fn downloads_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("adhd-dl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.json"), "x").unwrap();
        assert_eq!(free_path(&dir, Path::new("a.json")), dir.join("a (2).json"));
        assert_eq!(free_path(&dir, Path::new("b.json")), dir.join("b.json"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
