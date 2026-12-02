// ADHD Dashboard for macOS: a menu bar timer plus a full dashboard window (Dock icon).
// Both show pages served by the local dashboard server.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod dashboard;
mod idle;
mod poller;
mod server;

use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{image::Image, AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;
use tauri_plugin_positioner::{Position, WindowExt};

pub struct AppState {
    server_pgid: Mutex<Option<i32>>,
    last_hidden: Mutex<Instant>,
    poke: Mutex<Sender<()>>,
}

const PANEL: &str = "panel";
/// Passed by "Launch at Login": start in the menu bar without opening the dashboard window.
const HIDDEN_FLAG: &str = "--hidden";

/// Show the panel under the tray icon (used by idle detection on your return).
pub fn show_panel(app: &AppHandle) {
    let Some(win) = app.get_webview_window(PANEL) else { return };
    let _ = win.move_window(Position::TrayBottomCenter);
    let _ = win.show();
    let _ = win.set_focus();
    let _ = win.eval("window.dispatchEvent(new Event('panel-shown'))");
}

fn toggle_panel(app: &AppHandle) {
    let Some(win) = app.get_webview_window(PANEL) else { return };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        return;
    }
    // Clicking the tray while the panel is open blurs (hides) it first; don't immediately reopen.
    if app.state::<AppState>().last_hidden.lock().unwrap().elapsed() < Duration::from_millis(250) {
        return;
    }
    let _ = win.move_window(Position::TrayBottomCenter);
    let _ = win.show();
    let _ = win.set_focus();
    let _ = win.eval("window.dispatchEvent(new Event('panel-shown'))");
}

/// Open the dashboard in the default browser instead of the app window. Falls back to macOS `open` if the opener plugin fails.
fn open_dashboard_in_browser(app: &AppHandle) -> Result<(), String> {
    let url = server::BASE.replace("127.0.0.1", "localhost");
    if let Err(e) = app.opener().open_url(&url, None::<&str>) {
        std::process::Command::new("/usr/bin/open")
            .arg(&url)
            .status()
            .map_err(|e2| format!("Couldn't open the browser ({e}; {e2})"))
            .and_then(|s| if s.success() { Ok(()) } else { Err(format!("Couldn't open the browser ({e})")) })?;
    }
    Ok(())
}

#[tauri::command]
fn open_dashboard(app: AppHandle) -> Result<(), String> {
    dashboard::open(&app);
    Ok(())
}

#[tauri::command]
fn hide_panel(app: AppHandle) {
    if let Some(w) = app.get_webview_window(PANEL) {
        let _ = w.hide();
    }
}

/// The panel calls this after changing a timer so the menu bar title updates right away.
#[tauri::command]
fn refresh(state: tauri::State<AppState>) {
    let _ = state.poke.lock().unwrap().send(());
}

fn main() {
    let (poke_tx, poke_rx) = channel::<()>();

    let app = tauri::Builder::default()
        // Only one copy may run; launching it again opens the dashboard window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| dashboard::open(app)))
        // Remembers the dashboard window's size and position (the panel always sits under the tray icon).
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[PANEL])
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec![HIDDEN_FLAG])))
        .manage(AppState {
            server_pgid: Mutex::new(None),
            last_hidden: Mutex::new(Instant::now() - Duration::from_secs(5)),
            poke: Mutex::new(poke_tx),
        })
        .invoke_handler(tauri::generate_handler![open_dashboard, hide_panel, refresh])
        .setup(move |app| {
            // Menu bar only until the dashboard window opens (dashboard.rs switches this).
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // Make sure the shared dashboard server is running.
            let handle = app.handle().clone();
            let resources = app.path().resource_dir().ok();
            std::thread::spawn(move || {
                let pgid = server::ensure_running(resources);
                *handle.state::<AppState>().server_pgid.lock().unwrap() = pgid;
            });

            // The panel: hidden until the tray is clicked, hides itself when it loses focus.
            let panel = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
                .title("ADHD Dashboard")
                .inner_size(360.0, 520.0)
                .resizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .build()?;
            let h = app.handle().clone();
            panel.on_window_event(move |e| {
                if let WindowEvent::Focused(false) = e {
                    if let Some(w) = h.get_webview_window(PANEL) {
                        if w.is_visible().unwrap_or(false) {
                            let _ = w.hide();
                            *h.state::<AppState>().last_hidden.lock().unwrap() = Instant::now();
                        }
                    }
                }
            });

            // Right-click menu.
            let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
            if autostart_on {
                let _ = app.autolaunch().enable(); // rewrite login items made before HIDDEN_FLAG existed
            }
            let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
            let browser = MenuItem::with_id(app, "browser", "Open in Browser", true, None::<&str>)?;
            let login = CheckMenuItem::with_id(app, "login", "Launch at Login", true, autostart_on, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit ADHD Dashboard", true, Some("Cmd+Q"))?;
            let menu = Menu::with_items(app, &[&open, &browser, &login, &PredefinedMenuItem::separator(app)?, &quit])?;
            let login_item = login.clone();

            TrayIconBuilder::with_id("main")
                .icon_templated(Image::from_bytes(include_bytes!("../icons/tray@2x.png"))?)
                .title("…")
                .tooltip("ADHD Dashboard")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "open" => dashboard::open(app),
                    "browser" => {
                        let _ = open_dashboard_in_browser(app);
                    }
                    "login" => {
                        let al = app.autolaunch();
                        let on = al.is_enabled().unwrap_or(false);
                        let _ = if on { al.disable() } else { al.enable() };
                        let _ = login_item.set_checked(al.is_enabled().unwrap_or(!on));
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle_panel(tray.app_handle());
                    }
                })
                .build(app)?;

            let h = app.handle().clone();
            std::thread::spawn(move || poller::run(h, poke_rx));
            let h = app.handle().clone();
            std::thread::spawn(move || idle::run(h));

            // Opened by you (Dock, Finder, Spotlight): show the dashboard. Started at login: stay in the menu bar.
            if !std::env::args().any(|a| a == HIDDEN_FLAG) {
                dashboard::open(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ADHD Dashboard");

    app.run(|app, event| match event {
        // Clicking the Dock icon (or opening the app again) while it's already running.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => dashboard::open(app),
        RunEvent::Exit => {
            // Only stop the server if this app started it.
            if let Some(pgid) = *app.state::<AppState>().server_pgid.lock().unwrap() {
                server::stop(pgid);
            }
        }
        _ => {}
    });
}
