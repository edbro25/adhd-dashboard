//! Idle detection: notices when you step away from the Mac while a timer is running,
//! and on your return asks whether to keep or discard that time.
//! The server decides whether anything was tracked in the gap and keeps the pending prompt,
//! so the browser dashboard shows the same question.

use crate::server::BASE;
use serde::Deserialize;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(source_state: i32, event_type: u32) -> f64;
}
const HID_SYSTEM_STATE: i32 = 1;
const ANY_INPUT_EVENT: u32 = u32::MAX;

/// Seconds since the last keyboard/mouse/trackpad input. No accessibility permission needed.
fn idle_seconds() -> f64 {
    unsafe { CGEventSourceSecondsSinceLastEventType(HID_SYSTEM_STATE, ANY_INPUT_EVENT) }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    idle_detect_minutes: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Away {
    from: i64,
    to: i64,
}
#[derive(Deserialize)]
struct Dash {
    away: Option<Away>,
}

fn threshold_minutes() -> Option<i64> {
    ureq::get(&format!("{BASE}/api/settings"))
        .timeout(Duration::from_secs(3))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Settings>().ok())
        .map(|s| s.idle_detect_minutes)
}

pub fn run(app: AppHandle) {
    const TICK: Duration = Duration::from_secs(5);
    let mut threshold_min: i64 = 10;
    let mut threshold_checked = Instant::now() - Duration::from_secs(3600);
    let mut away_from: Option<i64> = None;
    let mut last_tick = now_ms();

    loop {
        std::thread::sleep(TICK);
        if threshold_checked.elapsed() > Duration::from_secs(60) {
            if let Some(m) = threshold_minutes() {
                threshold_min = m;
            }
            threshold_checked = Instant::now();
        }
        let now = now_ms();
        let gap = now - last_tick; // large after the Mac slept
        last_tick = now;
        if threshold_min <= 0 {
            away_from = None;
            continue;
        }
        let threshold_ms = threshold_min * 60_000;
        let idle_ms = (idle_seconds() * 1000.0) as i64;

        match away_from {
            None if idle_ms >= threshold_ms => away_from = Some(now - idle_ms),
            // Slept and woke up already active: the sleep itself was the away period.
            None if gap >= threshold_ms => report(&app, now - gap, now - idle_ms),
            Some(from) if idle_ms < 5_000 => {
                report(&app, from, now - idle_ms);
                away_from = None;
            }
            _ => {}
        }
    }
}

fn report(app: &AppHandle, from: i64, to: i64) {
    if to <= from {
        return;
    }
    let res = ureq::post(&format!("{BASE}/api/timer/away"))
        .timeout(Duration::from_secs(5))
        .send_json(serde_json::json!({ "from": from, "to": to }));
    let Ok(res) = res else { return };
    let Ok(dash) = res.into_json::<Dash>() else { return };
    // The server only returns a pending period when tracked time overlapped it.
    if let Some(away) = dash.away {
        let mins = ((away.to - away.from) as f64 / 60_000.0).round() as i64;
        let _ = app
            .notification()
            .builder()
            .title("Welcome back")
            .body(format!("You were away {mins} min while a timer was running. Keep or discard that time?"))
            .show();
        crate::show_panel(app);
    }
}
