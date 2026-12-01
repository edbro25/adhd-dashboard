# Roadmap

Each phase ships only when the previous one works well day to day.
Everything that connects to an outside service (integrations, then the AI assistant) comes last, so the core works fully offline first.

## Phase 1: Working MVP ✅
- Dashboard: date, score, today's total, goal progress, time remaining, celebration state
- Five default projects, plus create, edit, recolor, set targets, archive, reorder
- Start / pause / resume / stop timers, with one active timer that survives restarts
- Combined daily goal (default 180 min) and Today's Focus recommendation
- Tasks with a "current task" per project and quick add
- Analytics: day / week / month / year / custom, with stacked charts, distribution, consistency and a table view
- Calendar month view of tracked time
- In-app nudges and optional browser notifications, with quiet hours
- SQLite persistence, JSON export, removable sample data

## Phase 2: macOS app ✅ (see [MACOS.md](MACOS.md))
- ✅ Tauri menu bar app sharing the same server and database as the browser
- ✅ Tray title with today's total and timer state; compact panel with goal progress, Today's Focus, one-tap timers, quick task, "Open dashboard"
- ✅ Native macOS notifications for nudges, launch at login, single instance
- ✅ Away detection ("you were away 24 min, keep or discard?"), including sleep
- ✅ Weekly summary notification
- ✅ Standalone .app (bundled Node + server, data in Application Support)
- Developer ID signing and notarization: documented; needs an Apple Developer account when it's time to distribute

## Phase 3: Integrations ✅ (built; connect each in the app)
1. Google Calendar: ✅ built (upcoming meetings, meeting nudges, auto + manual project links, planned vs. tracked per day, [guide](GOOGLE_CALENDAR.md)).
   Still needs connecting to a real account and verifying.
2. ✅ GitHub: read-only fine-grained tokens, multiple accounts, repos auto/manually linked to projects, commits/PRs/issues on cards and in a feed ([guide](GITHUB.md))
3. ✅ Gmail: read-only metadata, multiple accounts, "waiting on you" and "follow up" lists, project links, Done ([guide](GMAIL.md))

## Phase 4: AI productivity assistant ✅ (see [AI.md](AI.md))
- ✅ "Plan my day": focus blocks with first steps, built from tasks, tracked history, calendar, email and GitHub (each source opt-in, previewable)
- ✅ Project check-ins: status, next action, blockers
- ✅ Delegated agent tasks (email drafts, tasks, GitHub issues/comments, calendar blocks) with an explicit approve/edit/reject step for every action

## Since then
- ✅ Access from anywhere: Tailscale Serve (free) or Cloudflare Tunnel + Access, verified on the Mac ([REMOTE_ACCESS.md](REMOTE_ACCESS.md))
