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

/// Where the adhd-dashboard checkout lives (debug builds run `npm run dev` there). Override with ADHD_DASHBOARD_HOME.
/// Release builds resolve it at runtime (~/Projects/adhd-dashboard) so the builder's own path isn't baked into the binary.
pub fn project_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("ADHD_DASHBOARD_HOME") {
        return PathBuf::from(dir);
    }
    #[cfg(debug_assertions)]
    return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    #[cfg(not(debug_assertions))]
    return home().join("Projects/adhd-dashboard");
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

pub fn log_path() -> PathBuf {
    let dir = home().join("Library/Logs/ADHD Dashboard");
    let _ = fs::create_dir_all(&dir);
    dir.join("server.log")
}

/// The standalone app keeps its database (and optional .env with integration credentials) here.
pub fn data_dir() -> PathBuf {
    home().join("Library/Application Support/ADHD Dashboard")
}

/// First run of the standalone app on a machine that used the source checkout:
/// bring the existing database and .env along so nothing is lost. Never overwrites.
fn migrate_from_checkout(data: &PathBuf) {
    let db = data.join("adhd-dashboard.db");
    if db.exists() {
        return;
    }
    let legacy = project_dir().join("data");
    if legacy.join("adhd-dashboard.db").exists() {
        for f in ["adhd-dashboard.db", "adhd-dashboard.db-wal", "adhd-dashboard.db-shm"] {
            if legacy.join(f).exists() {
                let _ = fs::copy(legacy.join(f), data.join(f));
            }
        }
    }
    let env = project_dir().join(".env");
    if env.exists() && !data.join(".env").exists() {
        let _ = fs::copy(env, data.join(".env"));
    }
}

/// Spawn the server in its own session/process group so it can be stopped as a unit.
/// - Release builds run the Node runtime + server bundled inside the app (no checkout or Node install needed).
/// - Debug builds run `npm run dev` in the checkout, through an interactive login shell so they use your Node.
/// Returns the process-group id when we started it, or None when it was already running.
pub fn ensure_running(resources: Option<PathBuf>) -> Option<i32> {
    if is_up() {
        return None;
    }
    let log = OpenOptions::new().create(true).append(true).open(log_path()).ok()?;
    let bundled = resources.map(|r| r.join("server")).filter(|s| s.join("server.mjs").exists());

    let mut cmd = match (cfg!(debug_assertions), bundled) {
        (false, Some(server)) => {
            let data = data_dir();
            fs::create_dir_all(&data).ok()?;
            migrate_from_checkout(&data);
            let mut c = Command::new(server.join("node"));
            c.arg(server.join("server.mjs"))
                .current_dir(&data) // .env is read from here
                .env("NODE_ENV", "production")
                .env("PORT", "3000")
                .env("DATABASE_PATH", data.join("adhd-dashboard.db"))
                .env("DIST_DIR", server.join("dist"));
            c
        }
        _ => {
            let mut c = Command::new("/bin/zsh");
            c.args(["-lic", "exec npm run dev"]).current_dir(project_dir());
            c
        }
    };
    let child = cmd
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

/// Append a line to the same log the server writes to.
pub fn log_line(msg: &str) {
    use std::io::Write;
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path()) {
        let _ = writeln!(f, "{msg}");
    }
}
