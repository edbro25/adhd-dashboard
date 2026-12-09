//! Background loop: keeps the menu bar title current and turns dashboard nudges into native notifications.

use crate::server::BASE;
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::mpsc::Receiver;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Timer {
    status: String,
    segment_started_at: Option<f64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Insight {
    id: String,
    kind: String,
    message: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Dashboard {
    now: f64,
    date: String,
    goal_minutes: f64,
    today_ms: f64,
    timer: Timer,
    insights: Vec<Insight>,
    #[serde(default)]
    sleep_pause: Option<SleepPause>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SleepPause {
    project_name: String,
    paused_at: f64,
}
#[derive(Deserialize)]
struct Notifications {
    enabled: bool,
    #[serde(default = "yes")]
    native: bool,
}
fn yes() -> bool {
    true
}
#[derive(Deserialize)]
struct Settings {
    notifications: Notifications,
}

fn fmt(ms: f64) -> String {
    let m = (ms / 60_000.0).floor().max(0.0) as i64;
    if m < 60 {
        format!("{m}m")
    } else {
        format!("{}h {:02}m", m / 60, m % 60)
    }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

pub fn run(app: AppHandle, poke: Receiver<()>) {
    let mut notified: HashSet<String> = HashSet::new();
    let mut notified_date = String::new();
    loop {
        match ureq::get(&format!("{BASE}/api/dashboard")).timeout(Duration::from_secs(3)).call() {
            Ok(res) => {
                if let Ok(d) = res.into_json::<Dashboard>() {
                    update_title(&app, &d);
                    if d.date != notified_date {
                        notified.clear();
                        notified_date = d.date.clone();
                    }
                    if notify(&app, &d, &mut notified) {
                        weekly_summary(&app);
                    }
                }
            }
            Err(_) => set_title(&app, ""),
        }
        // Wake every 15s, or immediately when the panel changes something.
        let _ = poke.recv_timeout(Duration::from_secs(15));
        while poke.try_recv().is_ok() {}
    }
}

fn update_title(app: &AppHandle, d: &Dashboard) {
    // Running timers keep ticking between polls.
    let extra = match (&*d.timer.status, d.timer.segment_started_at) {
        ("running", Some(_)) => (now_ms() - d.now).max(0.0),
        _ => 0.0,
    };
    let today = d.today_ms + extra;
    let prefix = if d.goal_minutes > 0.0 && today >= d.goal_minutes * 60_000.0 {
        "✓ "
    } else if d.timer.status == "running" {
        "● "
    } else if d.timer.status == "paused" {
        "❚❚ "
    } else {
        ""
    };
    set_title(app, &format!("{prefix}{}", fmt(today)));
}

fn set_title(app: &AppHandle, title: &str) {
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_title(Some(title));
    }
}

/// Sends notifications for new nudges. Returns whether macOS notifications are wanted at all.
fn notify(app: &AppHandle, d: &Dashboard, seen: &mut HashSet<String>) -> bool {
    let wants = ureq::get(&format!("{BASE}/api/settings"))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Settings>().ok())
        .map(|s| s.notifications.enabled && s.notifications.native)
        .unwrap_or(false);
    for i in &d.insights {
        if i.kind == "streak" || !seen.insert(i.id.clone()) {
            continue;
        }
        if wants {
            let _ = app.notification().builder().title("ADHD Dashboard").body(&i.message).show();
        }
    }
    // The timer was paused because the Mac slept or shut down: say so once, on wake.
    if let Some(p) = &d.sleep_pause {
        if seen.insert(format!("sleep-{}", p.paused_at)) && wants {
            let _ = app
                .notification()
                .builder()
                .title("Timer paused while your Mac slept")
                .body(format!("{} stopped when your Mac went to sleep. Open the menu bar to resume.", p.project_name))
                .show();
        }
    }
    wants
}

#[derive(Deserialize)]
struct Weekly {
    due: bool,
    title: Option<String>,
    body: Option<String>,
}

/// Monday-morning recap. The server hands it out once per week, so asking every poll is safe.
fn weekly_summary(app: &AppHandle) {
    let Ok(res) = ureq::post(&format!("{BASE}/api/summary/weekly/claim")).timeout(Duration::from_secs(3)).call() else { return };
    let Ok(w) = res.into_json::<Weekly>() else { return };
    if w.due {
        let _ = app
            .notification()
            .builder()
            .title(w.title.unwrap_or_else(|| "Your week".into()))
            .body(w.body.unwrap_or_default())
            .show();
    }
}
