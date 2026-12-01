# Roadmap

Each phase ships only when the previous one works well day to day.

## Phase 1: Working MVP ✅ (this release)
- Dashboard: date, score, today's total, goal progress, time remaining, celebration state
- Five default projects, plus create, edit, recolor, set targets, archive, reorder
- Start / pause / resume / stop timers, with one active timer that survives restarts
- Combined daily goal (default 180 min) and Today's Focus recommendation
- Tasks with a "current task" per project and quick add
- Analytics: day / week / month / year / custom, with stacked charts, distribution, consistency and a table view
- Calendar month view of tracked time
- In-app nudges and optional browser notifications, with quiet hours
- SQLite persistence, JSON export, removable sample data

## Phase 2: macOS app
- Tauri shell that starts the same Node server as a sidecar, so there's one database and one set of logic
- Menu bar (tray) icon with a compact panel: today's total, goal ring, project shortcuts, start/pause, quick task, "Open dashboard"
- Native macOS notifications (replacing browser notifications), weekly summary
- Idle detection ("you've been away 20 min, keep or discard?") for reliable background tracking
- Launch at login

## Phase 3: Integrations
1. Google Calendar: upcoming meetings, planned blocks vs. tracked time, link events to projects
2. GitHub: link repos to projects, show commits, PRs and issues on cards
3. Gmail: project-related threads and follow-ups (read-only)
4. AI provider plumbing (Claude first)

## Phase 4: AI productivity assistant
- Morning briefing ("Here's your plan for today…") built from tasks, calendar and history
- Project summaries, blockers, next-action suggestions
- Delegated agent tasks with an explicit approve/deny step for every action
