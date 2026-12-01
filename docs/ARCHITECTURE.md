# Architecture

ADHD Dashboard is a **local-first** app. Your data lives in one SQLite file on your own machine.
There is no account and no cloud server. Nothing leaves your computer unless you connect an integration or use the optional AI assistant, which sends only what you allow and only when you ask.

## Stack (and why)

| Layer | Choice | Why |
|---|---|---|
| UI | React 18 + TypeScript + Vite | Fast dev loop, small bundle, and the same build runs in a browser tab or inside a Tauri webview. |
| Styling | Tailwind CSS + hand-rolled primitives in `web/src/components/ui.tsx` | shadcn/ui-style components without the generator. Tokens are CSS variables, so dark and light mode share the same classes. |
| Charts | Recharts | Declarative, React-native, good enough for every MVP chart. |
| Data fetching | TanStack Query | Caching, invalidate-after-mutation, background refetch. |
| API | Node + Express + TypeScript (`tsx`) | Plain REST, one process, nothing to deploy. |
| Storage | SQLite via `better-sqlite3` | Zero-config, one file, synchronous and fast. Schema is plain SQL, so it can be ported to Postgres for future sync. |
| Desktop (Phase 2) | Tauri | ~10 MB native shell with a menu bar (tray) API. It wraps the same web build and starts the same API as a sidecar. |

Requires Node.js 24 LTS (`.nvmrc`). Rust is only needed to build the Mac app.

## Process layout

```
 ┌──────────── Browser tab (localhost:3000) ─────────────┐     ┌─ Phase 2: Tauri ─────────────┐
 │  React SPA  ── fetch /api/* ──┐                       │     │  menu-bar panel (same SPA,   │
 └───────────────────────────────┼───────────────────────┘     │  route /menubar) + sidecar    │
                                 ▼                             └───────────────┬──────────────┘
                      Express API (server/)  ◄──────────────────────────────────┘
                         │  services: timer, projects, tasks, analytics, insights
                         │  integrations/ (plugin registry, Phase 3)
                         ▼
                 SQLite file  data/adhd-dashboard.db
```

* **Dev:** `npm run dev` runs Vite on **:3000** (it proxies `/api` to the API on :3011) and the API with hot reload.
* **Prod / daily use:** `npm run build && npm start` serves the built SPA and the API together on **:3000**.
* **Tauri (Phase 2):** the menu bar app starts the same server as a sidecar and points its webviews at it.
  The browser dashboard and the menu bar share one database and one copy of the business logic.

## Folder structure

```
adhd-dashboard/
├─ server/                 API + all business logic (the single source of truth)
│  ├─ index.ts             Express app, static hosting of the built UI
│  ├─ db.ts                open SQLite, run migrations
│  ├─ migrations.ts        versioned SQL migrations
│  ├─ repo.ts              row ⇄ type mapping, CRUD
│  ├─ timer.ts             start / pause / resume / stop state machine
│  ├─ time.ts              local-day math, splitting entries across midnight
│  ├─ dashboard.ts         today's numbers, score, Today's Focus, insights
│  ├─ analytics.ts         day/week/month/year aggregation from real entries
│  ├─ routes.ts            REST endpoints
│  ├─ seed.ts              realistic sample data (removable)
│  └─ integrations/        plugin interface + registry (Phase 3)
├─ shared/types.ts         types used by both server and web
├─ web/                    React SPA
│  └─ src/{pages,components,lib}
│     └─ demo/             live demo: sql.js (SQLite in WebAssembly) + an in-browser API router reusing server/ modules
├─ site/                   website landing page (GitHub Pages; .github/workflows/pages.yml deploys it with the demo)
├─ docs/                   architecture, data model, integrations guide, roadmap
└─ data/                   your local database (git-ignored)
```

## Core data model

All timestamps are epoch milliseconds in UTC. A "day" is computed in the machine's local time zone at query time.
That way travel doesn't corrupt history, and entries that cross midnight are split correctly.

```
projects        id, name, color, daily_goal_minutes, sort_order, archived, created_at
tasks           id, project_id → projects, title, status(todo|doing|done), is_current,
                due_date, created_at, completed_at
time_entries    id, project_id → projects, task_id → tasks?, started_at, ended_at (NULL = running),
                note, source(timer|manual|sample)
timer_state     single row: status(idle|running|paused), project_id, task_id, entry_id,
                session_started_at, session_accumulated_ms, segment_started_at
settings        key → JSON value  (daily goal, theme, notification prefs …)
integrations    id, enabled, status, config JSON, last_sync_at, last_error   (Phase 3)
schema_version  migration bookkeeping
```

Design notes:

* **Time is stored as entries, never as counters.** Every total (today, week, month, lifetime, analytics) is derived from `time_entries`.
  The numbers are always real tracked data, and editing or deleting an entry fixes every report at once.
* **Pause = close the current entry, remember the session.** Pausing writes a finished entry. Resuming opens a new one on the same project.
  `timer_state` remembers the session, so the UI can show "this focus session: 47 min" across pauses.
  Starting a different project automatically stops the running one, because only one timer runs at a time.
* **Crash safety.** A running timer is just an open row. If the app quits mid-session, the timer is still running when you come back.
  Entries over 12 hours are capped as a safety net.
* **Postgres-ready.** Plain integer PKs, ISO-ish columns, no SQLite-only types.
  Future sync can add `uuid` and `updated_at` columns in a migration without touching the UI.

## Today's Focus and the score

* **Daily goal** is combined (default 180 min across all projects).
* **Per-project share** is a project's `daily_goal_minutes`, or `goal ÷ active projects` when that's 0 (180 ÷ 5 = 36 min).
* **Today's Focus** picks the project furthest below its share. Ties are broken by "untouched today", then "least recent activity".
  It suggests `min(share remaining, total remaining)` minutes, so it answers "what should I work on right now?"
* **Score (0–100)** = 75% goal progress + 25% coverage (projects touched today ÷ active projects).
  Both inputs come from tracked time, with no self-reported or estimated productivity.

## Integrations and AI (extension points)

`server/integrations/types.ts` defines the `Integration` interface: `connect`, `disconnect`, `sync`, `status`, declared `scopes`.
Each plugin also gets an optional `projectActivity(projectId)` hook so it can surface items such as GitHub commits on a project card.
AI providers (Phase 4) plug in through the same registry and read from the same services. Nothing in the core depends on them.
See [INTEGRATIONS.md](./INTEGRATIONS.md).

## First milestone (Phase 1 / M1) — what "done" means

1. `npm install && npm run dev` opens a working dashboard at http://localhost:3000 with five sample projects and ~10 weeks of realistic history.
2. Start / pause / resume / stop works. Switching projects stops the old timer, and the timer survives reloads and restarts.
3. The header shows date, score, today's total, progress toward 3 h, time remaining, and a celebration state when the goal is hit.
4. Project cards show today/week/month/lifetime, daily progress, current task, last activity, and timer controls.
5. Projects can be created, edited (name, color, goal), archived, and reordered. Tasks can be added, completed, and set as current.
6. Analytics has daily, weekly, monthly, yearly, and custom ranges, all computed from entries.
7. Settings covers the daily goal, theme, notifications, and quiet hours, plus "remove sample data".
8. Unit tests cover day-splitting, aggregation, and focus selection.

## Website and live demo

`npm run site:build` produces the public site at https://edbro25.github.io/adhd-dashboard/: the landing page from `site/`, plus
`/demo/`, the real dashboard built with `VITE_DEMO=1`. In demo mode `web/src/lib/api.ts` sends every call to
`web/src/demo/backend.ts` instead of `fetch`: a small router over the same server modules (`repo`, `timer`, `dashboard`,
`analytics`, …), running on sql.js through a better-sqlite3–compatible wrapper (`web/src/demo/sqlite.ts`). The schema comes from
the same `server/migrations.ts`, so the demo can't drift from the app. Sample data, including calendar, inbox, GitHub and
AI examples, is seeded in memory on each page load. Nothing is persisted or sent anywhere, and connecting accounts or calling
Claude is disabled. The `.github/workflows/pages.yml` workflow tests and deploys it on every push to `main`.
