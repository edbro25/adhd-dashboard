# macOS app

The Mac app is a small Tauri shell around the same dashboard you use in the browser: a menu bar timer, plus the full dashboard in its own window.
It does not have its own copy of your data or logic. It talks to the local server, so the browser and the menu bar always agree.

```
 menu bar  [✓ 1h 46m]  ← tray title, refreshed every 15 s (and instantly after you start/stop a timer)
     │ click
     ▼
 ┌ panel (360×520) ─────────────┐     loads http://127.0.0.1:3000/menubar
 │ away prompt · today · focus  │ ──► same React app, compact route
 │ next event · project timers  │
 │ quick task · open dashboard  │
 └──────────────────────────────┘
 Rust side (src-tauri/):
   server.rs   start the dashboard server if it isn't running (bundled Node in release builds);
               stop it on quit, and a watcher stops it if the app is force-killed
   poller.rs   poll /api/dashboard → tray title, native notifications, weekly summary
   idle.rs     macOS input-idle time → "you were away, keep or discard?"
   dashboard.rs  the dashboard window: Dock icon while open, outside links → browser, downloads
   main.rs     tray icon, right-click menu, panel window, single instance, launch at login
```

## Requirements

- **To use it:** macOS 12+ (Apple silicon). Download the `.dmg` from [Releases](https://github.com/edbro25/adhd-dashboard/releases/latest), or build it yourself below. The app is self-contained, with Node.js 24 and the server bundled inside (~130 MB).
- **To build it:** Node.js 24 LTS (`nvm use`), `npm install`, and Rust (`brew install rustup && rustup default stable`).
  The npm scripts add Homebrew's rustup to `PATH` themselves.

## Build and run

```bash
npm run app:build    # → src-tauri/target/release/bundle/macos/ADHD Dashboard.app (+ .dmg)
npm run app:dev      # debug build for development; runs `npm run dev` from your checkout
```

Then install it (or update an existing install):

```bash
npm run app:install   # quits the running app, copies it to /Applications, checks the signature, relaunches
```

Always run the copy in `/Applications`, not the one in `src-tauri/target/`, because every build replaces that folder.
Your data lives in `~/Library/Application Support/ADHD Dashboard/` and is never touched by installing or updating.

## Where things live

| What | Where |
|---|---|
| Your data (standalone app) | `~/Library/Application Support/ADHD Dashboard/adhd-dashboard.db` |
| Integration credentials (`GOOGLE_CLIENT_ID`, …) | `~/Library/Application Support/ADHD Dashboard/.env` |
| Server log | `~/Library/Logs/ADHD Dashboard/server.log` |

On first launch, if the app finds a database and `.env` in the checkout it was built from, it copies them over. It never overwrites.
To have `npm run dev` use the same data, set `DATABASE_PATH` in the checkout's `.env` to the path above.

How the bundle is made: `scripts/bundle-server.mjs` uses esbuild to bundle the server into one file.
It copies that file, the built UI, the SQLite native addon and the Node runtime that ran the build into `build/standalone/`.
Tauri ships that folder in `Contents/Resources/server/`.

## Using it

| Action | How |
|---|---|
| See today's total | Look at the menu bar. `●` means a timer is running, `❚❚` paused, and `✓` means the goal is reached. |
| Start / pause a project | Click the icon, then click the project row |
| Quick task | Type in the panel's task field and press Enter |
| Full dashboard | Click the app in the Dock, **Open dashboard** in the panel, or right-click → Open Dashboard. ⌘W closes the window; the menu bar timer keeps running |
| Dashboard in your browser | Right-click → Open in Browser |
| Launch at login | Right-click → Launch at Login |
| Close the panel | Click elsewhere, or press Esc |
| Quit | ⌘Q, or right-click → Quit (this stops the server too, so your phone can't connect) |

### Away detection

If no keyboard, mouse or trackpad input arrives for a while (default 10 min, set under **Settings → Away from your Mac**) while a timer runs,
you're asked when you come back: **"You were away 24 min. Keep or discard?"** The question appears as a notification,
opens the panel, and also shows on the browser dashboard.
- **Discard** removes exactly that span from your tracked time. A running timer keeps going from the moment you returned.
- **Keep** counts it, which is right for thinking, reading or a meeting away from the keyboard.
- Idle time while the Mac is awake is never discarded without you choosing it.

### Sleep and shutdown stop the clock

When the Mac sleeps (lid closed, idle sleep), shuts down, quits the app or runs out of battery while a timer runs,
the timer is **paused at the last moment the Mac was awake**. Nothing to answer: on wake a notification and the panel say
*"SPAT paused at 10:14 pm"* with **Resume** and **Dismiss**. The server notices on its own (its 5-second tick arrives
minutes late after sleep; after a shutdown it checks the last moment it saved, every 15 s), so this also works without
the menu bar app. Short gaps under 2 minutes, like an app restart, don't pause anything.
It reads the system's input-idle time; no accessibility or screen permission is needed.

### Notifications

Native notifications cover the dashboard's nudges (quiet hours and per-type toggles apply).
A **weekly summary** arrives on the first morning of your week, after 9:00, with last week's hours, goal days,
top and bottom project and the change from the week before. Preview it under **Settings → Notifications**.
Turn all of them off with **Settings → macOS notifications**.

## Signing and distribution

`npm run app:build` compiles with `--remap-path-prefix=$HOME=~`, so the binary records build paths as `~/…` instead of
`/Users/<you>/…`. A build you share doesn't reveal your macOS username.

Builds are **ad-hoc signed** (`signingIdentity: "-"`): the whole bundle is sealed, so `codesign --verify --deep --strict` passes and macOS keeps
permissions like notifications attached to the app. They run on the Mac that built them. Anyone opening a downloaded copy gets a warning the first time: open the app once,
then go to **System Settings → Privacy & Security** and click **Open Anyway** (on macOS 14 and earlier, right-click the app → **Open** also works).
If macOS says the app "is damaged", the download was quarantined: run `xattr -dr com.apple.quarantine "/Applications/ADHD Dashboard.app"`.
To ship builds other people can open normally, sign with a Developer ID certificate and notarize. That needs an Apple Developer account ($99/year).

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID="you@example.com" APPLE_PASSWORD="app-specific-password" APPLE_TEAM_ID="TEAMID"
npm run app:build    # Tauri signs, submits for notarization and staples automatically
```

Not yet tested: notarization may need the bundled `node` binary (in `Contents/Resources/server/`) signed with your identity and the hardened runtime.
If Apple rejects the submission, sign it before `tauri build`: `codesign --force --options runtime --sign "$APPLE_SIGNING_IDENTITY" build/standalone/node`.
