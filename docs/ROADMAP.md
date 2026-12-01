# Roadmap

Each phase ships only when the previous one works well day to day.
External integrations come last, so the core works fully offline first.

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

## Phase 2: macOS app (in progress, see [MACOS.md](MACOS.md))
- ✅ Tauri menu bar app sharing the same server and database as the browser
- ✅ Tray title with today's total and timer state; compact panel with goal progress, Today's Focus, one-tap timers, quick task, "Open dashboard"
- ✅ Native macOS notifications for nudges, launch at login, single instance
- ⏳ Idle detection ("you've been away 20 min, keep or discard?")
- ⏳ Weekly summary notification
- ⏳ Standalone .app (bundled Node sidecar), signing and notarization

## Phase 3: AI productivity assistant
- Morning briefing ("Here's your plan for today…") built from tasks and tracked history
- Project summaries, blockers, next-action suggestions
- Delegated agent tasks with an explicit approve/deny step for every action

## Phase 4: Integrations (last, all set up together)
1. Google Calendar: ✅ built (upcoming meetings, meeting nudges, auto + manual project links, planned vs. tracked per day, [guide](GOOGLE_CALENDAR.md)).
   Still needs connecting to a real account and verifying.
2. GitHub: link repos to projects, show commits, PRs and issues on cards
3. Gmail: project-related threads and follow-ups (read-only)
4. Calendar-aware AI: feed meetings and repo/email activity into the Phase 3 assistant
