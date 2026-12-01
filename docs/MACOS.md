# macOS menu bar app

The menu bar app is a small Tauri shell around the same dashboard you use in the browser.
It does not have its own copy of your data or logic. It talks to the local server, so the browser and the menu bar always agree.

```
 menu bar  [✓ 1h 46m]  ← tray title, refreshed every 15 s (and instantly after you start/stop a timer)
     │ click
     ▼
 ┌ panel (360×520) ─────────────┐     loads http://127.0.0.1:3000/menubar
 │ today · goal ring · focus    │ ──► same React app, compact route
 │ one-tap project timers       │
 │ quick task · open dashboard  │
 └──────────────────────────────┘
 Rust side (src-tauri/):
   server.rs   start the dashboard server if it isn't running; stop it on quit if we started it
   poller.rs   poll /api/dashboard → tray title + native notifications for new nudges
   main.rs     tray icon, right-click menu, panel window, single-instance, launch at login
```

## Requirements

- macOS 12+
- Node 18.18+ (20/22 recommended) and the repo's dependencies (`npm install`)
- Rust (`brew install rustup && rustup default stable`). The npm scripts add Homebrew's rustup to `PATH` themselves.

## Run it

```bash
npm run app:dev      # debug build; starts `npm run dev` for you if the server isn't already running
npm run app:build    # release .app (and .dmg) in src-tauri/target/release/bundle/macos/
```

Drag `ADHD Dashboard.app` into `/Applications` if you like.
The release app starts the server with `npm start` (building `dist/` first if needed), in the repo folder it was built from.
To use a different checkout, set `ADHD_DASHBOARD_HOME`.
Server output goes to `~/Library/Logs/ADHD Dashboard/server.log`.

## Using it

| Action | How |
|---|---|
| See today's total | Look at the menu bar. `●` means a timer is running, `❚❚` paused, and `✓` means the goal is reached. |
| Start / pause a project | Click the icon, then click the project row |
| Quick task | Type in the panel's task field and press Enter |
| Full dashboard | **Open dashboard** in the panel, or right-click → Open Dashboard |
| Launch at login | Right-click → Launch at Login |
| Close the panel | Click elsewhere, or press Esc |
| Quit | Right-click → Quit (this stops the server if the app started it) |

Native notifications use the same nudges as the dashboard (quiet hours, per-type toggles). Turn them off in **Settings → macOS notifications**.
The first one asks for macOS permission.

## Known limits (next milestones)

- **Not standalone yet.** The app runs the server from your checkout through your shell's Node.
  Bundling Node and the server inside the .app (sidecar) is the next packaging step, for people who just want to download it.
- **Unsigned.** On first open, right-click the app → Open. Signing and notarization come with public releases.
- **Idle detection** ("you were away 25 min, keep or discard?") and the **weekly summary** notification are the next features.
