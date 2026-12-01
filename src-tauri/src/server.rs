//! Starts (and later stops) the local dashboard server if it isn't already running.
//! The Mac app and the browser share this one server and its SQLite database.

use std::fs::{self, OpenOptions};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

pub const BASE: &str = "http://127.0.0.1:3000";

pub fn is_up() -> bool {
    ureq::get(&format!("{BASE}/api/health"))
        .timeout(Duration::from_millis(800))
        .call()
        .is_ok()
}

/// Where the adhd-dashboard checkout lives. Override with ADHD_DASHBOARD_HOME.
pub fn project_dir() -> PathBuf {
    std::env::var_os("ADHD_DASHBOARD_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."))
}

pub fn log_path() -> PathBuf {
    let dir = PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/Logs/ADHD Dashboard");
    let _ = fs::create_dir_all(&dir);
    dir.join("server.log")
}

/// Spawn the server in its own session/process group so it can be stopped as a unit.
/// Runs through an interactive login shell so it finds the same Node (nvm, Homebrew…) as your terminal.
/// Returns the process-group id when we started it, or None when it was already running.
pub fn ensure_running() -> Option<i32> {
    if is_up() {
        return None;
    }
    let dir = project_dir();
    let script = if cfg!(debug_assertions) {
        "npm run dev"
    } else if dir.join("dist/index.html").exists() {
        "npm start"
    } else {
        "npm run build && npm start"
    };
    let log = OpenOptions::new().create(true).append(true).open(log_path()).ok()?;
    let child = Command::new("/bin/zsh")
        .args(["-lic", &format!("exec {script}")])
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(log.try_clone().ok()?)
        .stderr(log)
        // New session with no controlling terminal: an interactive shell attached to the
        // launching terminal would otherwise be stopped by SIGTTOU/SIGTTIN. Its pid is also the group id.
        .pre_exec_setsid()
        .spawn()
        .ok()?;
    let pgid = child.id() as i32;
    watch_parent(pgid);
    Some(pgid)
}

/// If this app dies without running its exit handler (crash, force-quit, terminal closed),
/// a tiny detached watcher stops the server group so nothing is left running in the background.
fn watch_parent(pgid: i32) {
    let me = std::process::id();
    let _ = Command::new("/bin/sh")
        .args(["-c", &format!("while kill -0 {me} 2>/dev/null; do sleep 2; done; kill -TERM -{pgid} 2>/dev/null")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .pre_exec_setsid()
        .spawn();
}

trait SetSid {
    fn pre_exec_setsid(&mut self) -> &mut Self;
}
impl SetSid for Command {
    fn pre_exec_setsid(&mut self) -> &mut Self {
        unsafe {
            self.pre_exec(|| {
                libc::setsid();
                Ok(())
            })
        }
    }
}

pub fn stop(pgid: i32) {
    unsafe {
        libc::kill(-pgid, libc::SIGTERM);
    }
}
