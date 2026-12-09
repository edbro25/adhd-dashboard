// Live-demo backend: the app's real server logic running in the visitor's browser on an in-memory SQLite (sql.js).
// It answers the same /api routes as the Node server. Nothing is sent anywhere; reloading the page starts fresh.
// Features that need real accounts or an API key answer with a friendly "install the app" message.
import type { DB } from "../../../server/db";
import { migrate } from "../../../server/migrations";
import { removeSampleData, resetAll, seedSampleData } from "../../../server/seed";
import * as repo from "../../../server/repo";
import { HttpError } from "../../../server/repo";
import { pauseTimer, resumeTimer, startTimer, stopTimer } from "../../../server/timer";
import { getDashboard } from "../../../server/dashboard";
import { getAnalytics } from "../../../server/analytics";
import { linkEvent, listEvents } from "../../../server/calendar";
import { updateThread } from "../../../server/email";
import { reposFor } from "../../../server/github";
import { reportAway, resolveAway } from "../../../server/away";
import { claimWeeklySummary, weeklySummary } from "../../../server/summary";
import { buildContext } from "../../../server/ai/context";
import { getRun, listRuns, reject, toAction } from "../../../server/agent/store";
import { addDays, dayKey, startOfDay, startOfWeek, HOUR, MIN } from "../../../server/time";
import type { AiSources, IntegrationInfo } from "@shared/types";
import { openBrowserDb } from "./sqlite";

const NOT_IN_DEMO = "This is the live demo, so it can't connect real accounts or call AI. Install ADHD Dashboard on your Mac to use it with your own.";
const DEMO_EMAIL = "you@example.com";
let sources: AiSources = { tasks: true, calendar: true, email: true, github: true };
let dbPromise: Promise<DB> | null = null;

function db(): Promise<DB> {
  dbPromise ??= openBrowserDb().then((d) => {
    migrate(d);
    seedSampleData(d);
    seedDemoExtras(d, Date.now());
    return d;
  });
  return dbPromise;
}

/** Sample calendar, email, GitHub and AI data so the Phase 3–4 screens have something to show. */
function seedDemoExtras(d: DB, now: number) {
  repo.updateSettings(d, { profile: { name: "Alex", assistantName: "Juno", assistantEmoji: "🦉", assistantAvatar: "", personality: "cheerful" } });
  const today = startOfDay(now);
  const at = (dayOffset: number, h: number, m = 0) => addDays(today, dayOffset) + h * HOUR + m * MIN;
  const nextHour = Math.ceil(now / HOUR) * HOUR;
  const integ = d.prepare("INSERT OR REPLACE INTO integrations (id, enabled, status, config, last_sync_at) VALUES (?, 1, 'connected', ?, ?)");
  integ.run("google-calendar", JSON.stringify({ accounts: [] }), now - 3 * MIN);
  integ.run("gmail", JSON.stringify({ accounts: [{ id: DEMO_EMAIL, email: DEMO_EMAIL }] }), now - 2 * MIN);
  integ.run("github", JSON.stringify({ accounts: [] }), now - 4 * MIN);
  integ.run("claude", JSON.stringify({}), now);

  const ev = d.prepare(
    "INSERT INTO calendar_events (id, integration_id, calendar_id, title, start_at, end_at, all_day, project_id, project_source, synced_at, html_link) VALUES (?, 'google-calendar', 'demo|primary', ?, ?, ?, ?, ?, ?, ?, NULL)",
  );
  ev.run("e1", "SPAT standup", nextHour + 15 * MIN, nextHour + 45 * MIN, 0, 1, "auto", now);
  ev.run("e2", "Walmart vendor call", nextHour + 2 * HOUR, nextHour + 3 * HOUR, 0, 2, "auto", now);
  ev.run("e3", "Dentist", nextHour + 4 * HOUR, nextHour + 5 * HOUR, 0, null, null, now);
  ev.run("e4", "Coloring Book print day", at(1, 0), at(2, 0), 1, 5, "auto", now);
  ev.run("e5", "Wonder Create storyboard block", at(1, 10), at(1, 12), 0, 3, "auto", now);
  ev.run("e6", "SPAT sprint planning", at(-1, 9), at(-1, 10, 30), 0, 1, "auto", now);
  ev.run("e7", "Deep work: Wonder Create", at(-1, 13), at(-1, 15), 0, 3, "manual", now);

  const th = d.prepare(
    `INSERT INTO email_threads (id, account_id, thread_id, subject, snippet, last_at, last_from, last_is_mine, message_count, unread, important, starred, in_inbox, automated, has_others, project_id, project_source, synced_at)
     VALUES (?, '${DEMO_EMAIL}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`,
  );
  th.run(`${DEMO_EMAIL}|t1`, "t1", "Walmart pricing question", "Could you confirm the Q1 numbers and send the sheet?", now - 2 * HOUR, "Jane Vendor", 0, 1, 1, 0, 0, 1, 2, "auto", now);
  th.run(`${DEMO_EMAIL}|t2`, "t2", "Coloring Book print proofs", "Proofs attached. Let us know about corrections by Friday.", now - 5 * HOUR, "Print Shop", 0, 3, 0, 0, 0, 1, 5, "auto", now);
  th.run(`${DEMO_EMAIL}|t3`, "t3", "Contract draft", "Here's the draft we discussed.", now - 20 * HOUR, "Ann", 0, 1, 0, 0, 1, 1, null, null, now);
  th.run(`${DEMO_EMAIL}|t4`, "t4", "SPAT proposal", "Following up on the proposal…", now - 5 * 24 * HOUR, "You", 1, 2, 0, 0, 0, 0, 1, "auto", now);

  const repoRow = d.prepare("INSERT INTO github_repos (id, account_id, full_name, private, pushed_at, html_url, project_id, project_source) VALUES (?, 'demo-user', ?, ?, ?, 'https://github.com', ?, ?)");
  repoRow.run("demo-user|demo-user/walmart-agent", "demo-user/walmart-agent", 1, now - HOUR, 2, "auto");
  repoRow.run("demo-user|demo-user/spat-maps", "demo-user/spat-maps", 0, now - 3 * HOUR, 1, "manual");
  repoRow.run("demo-user|acme/coloring-book", "acme/coloring-book", 1, now - 26 * HOUR, 5, "auto");
  repoRow.run("demo-user|demo-user/dotfiles", "demo-user/dotfiles", 0, now - 50 * HOUR, null, null);
  const act = d.prepare("INSERT INTO github_activity (id, repo_id, kind, number, title, url, author, is_mine, state, at) VALUES (?, ?, ?, ?, ?, 'https://github.com', ?, ?, ?, ?)");
  let n = 0;
  const a = (repo: string, kind: string, num: number | null, title: string, author: string, mine: number, state: string | null, hAgo: number) =>
    act.run(`a${n++}`, `demo-user|${repo}`, kind, num, title, author, mine, state, now - hAgo * HOUR);
  ["Add vendor pricing import", "Fix CSV parser edge case", "Refactor API client", "Tests for export"].forEach((t, i) => a("demo-user/walmart-agent", "commit", null, t, "demo-user", 1, null, 1 + i * 9));
  a("demo-user/walmart-agent", "pr", 7, "Pricing sheet export", "demo-user", 1, "open", 2);
  a("demo-user/walmart-agent", "issue", 9, "Login fails on Safari", "client", 0, "open", 5);
  a("demo-user/spat-maps", "commit", null, "Speed up tile rendering", "demo-user", 1, null, 30);
  a("demo-user/spat-maps", "pr", 3, "Offline map cache", "demo-user", 1, "merged", 26);
  a("acme/coloring-book", "commit", null, "Ink pages 12–16", "artist", 0, null, 26);

  const briefing = {
    greeting: "Good to see you. Here's a calm plan for the rest of today.",
    summary: "Two untouched projects get a short block each, then clear the Walmart email that's waiting on you.",
    blocks: [
      { projectId: 4, project: "Yankee Clipper", minutes: 35, firstStep: "Open the Q1 budget doc and list the three biggest line items", why: "Untouched today and behind its target", startAfter: null },
      { projectId: 5, project: "Coloring Book", minutes: 30, firstStep: "Open the print-shop proofs and mark corrections", why: "The print shop is waiting on your reply", startAfter: null },
      { projectId: 2, project: "Walmart", minutes: 20, firstStep: "Reply to Jane with the Q1 numbers", why: "Waiting on you for 2 hours", startAfter: null },
    ],
    headsUp: ["SPAT standup in under an hour.", "SPAT proposal: no reply in 5 days. Worth a nudge."],
  };
  d.prepare("INSERT INTO ai_results (kind, day, project_id, content, model, input_tokens, output_tokens, cost_usd, created_at) VALUES ('briefing', ?, NULL, ?, 'claude-opus-5-5', 2100, 720, 0.023, ?)").run(dayKey(now), JSON.stringify(briefing), now - 10 * MIN);

  const run = d
    .prepare("INSERT INTO agent_runs (prompt, status, summary, cost_usd, created_at, finished_at) VALUES (?, 'done', ?, 0.04, ?, ?)")
    .run(
      "Reply to Jane about the Q1 pricing numbers and add a task to send them",
      "I drafted a reply telling Jane the numbers will arrive Thursday, and proposed a Walmart task to send them. Review and approve below.",
      now - 6 * MIN,
      now - 5 * MIN,
    ).lastInsertRowid;
  const step = d.prepare("INSERT INTO agent_steps (run_id, tool, input, ok, created_at) VALUES (?, ?, ?, 1, ?)");
  for (const [t, i] of [["list_emails", {}], ["read_email_thread", { threadId: `${DEMO_EMAIL}|t1` }], ["list_tasks", { project: "Walmart" }], ["propose_email_draft", {}], ["propose_task", {}]] as const)
    step.run(run, t, JSON.stringify(i), now);
  const action = d.prepare("INSERT INTO agent_actions (run_id, kind, payload, status, created_at) VALUES (?, ?, ?, 'pending', ?)");
  action.run(run, "gmail_draft", JSON.stringify({ account: DEMO_EMAIL, to: "jane@vendor.example", subject: "Re: Walmart pricing question", body: "Hi Jane,\n\nThanks for the nudge. I'll have the Q1 numbers to you by Thursday.\n\nBest,\nAlex", threadId: `${DEMO_EMAIL}|t1`, threadSubject: "Walmart pricing question" }), now);
  action.run(run, "task_create", JSON.stringify({ projectId: 2, project: "Walmart", title: "Send Jane the Q1 pricing numbers", makeCurrent: true }), now);
}

const SCOPES: Record<string, IntegrationInfo["scopes"]> = {
  "google-calendar": [{ id: "calendar.readonly", description: "Read your calendars and events" }],
  github: [{ id: "contents", description: "Read commit history, pull requests and issues (read-only)" }],
  gmail: [{ id: "gmail.readonly", description: "Read email metadata and short previews (bodies are never stored)" }],
  claude: [{ id: "projects", description: "Project names, targets and tracked minutes (always)" }],
};

function integrations(d: DB): IntegrationInfo[] {
  const base = { missingEnv: [], available: true, status: "connected" as const, lastError: null };
  const synced = (id: string) => (d.prepare("SELECT last_sync_at t FROM integrations WHERE id = ?").get(id) as { t: number } | undefined)?.t ?? null;
  const threads = (d.prepare("SELECT COUNT(*) c FROM email_threads").get() as { c: number }).c;
  return [
    { ...base, id: "google-calendar", name: "Google Calendar", category: "calendar", phase: 3, lastSyncAt: synced("google-calendar"), account: DEMO_EMAIL, scopes: SCOPES["google-calendar"],
      description: "See upcoming meetings from one or more Google accounts, link events to projects, and compare scheduled time with what you actually tracked.",
      accounts: [{ id: DEMO_EMAIL, email: DEMO_EMAIL, error: null, needsReconnect: false, canWrite: false, calendars: [{ id: "primary", name: DEMO_EMAIL, color: "#3987e5", selected: true }, { id: "holidays", name: "Holidays", color: null, selected: false }] }] },
    { ...base, id: "github", name: "GitHub", category: "dev", phase: 3, lastSyncAt: synced("github"), account: "@demo-user", scopes: SCOPES.github,
      description: "Link repositories to projects and see commits, pull requests and issues on your project cards.",
      accounts: [{ id: "demo-user", email: "@demo-user", error: null, needsReconnect: false, repos: reposFor(d, "demo-user") }] },
    { ...base, id: "gmail", name: "Gmail", category: "email", phase: 3, lastSyncAt: synced("gmail"), account: DEMO_EMAIL, scopes: SCOPES.gmail,
      description: "See which emails are waiting on you and which need a follow-up, linked to your projects. Read-only: never sends, archives or deletes.",
      accounts: [{ id: DEMO_EMAIL, email: DEMO_EMAIL, error: null, needsReconnect: false, canWrite: false, threads }] },
    { ...base, id: "claude", name: "AI assistant (Claude)", category: "ai", phase: 4, lastSyncAt: null, account: "Demo (no API key)", scopes: SCOPES.claude,
      description: "Plans your day and checks in on projects using Claude. Opt-in: nothing is sent until you ask, and you choose which data goes.",
      ai: { sources, keySource: "saved", spendThisMonthUsd: 0.06 } },
  ];
}

// ---------- tiny router mirroring server/routes.ts ----------
type Handler = (d: DB, ctx: { params: Record<string, string>; query: URLSearchParams; body: any }) => unknown;
const routes: [string, RegExp, string[], Handler][] = [];
const on = (method: string, pattern: string, h: Handler) => {
  const keys: string[] = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)"))}$`);
  routes.push([method, re, keys, h]);
};
const num = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Invalid id");
  return n;
};
const notInDemo = () => { throw new HttpError(400, NOT_IN_DEMO); };

on("GET", "/health", () => ({ ok: true }));
on("GET", "/remote-access", () => ({ configured: false, protected: false, state: "off", hostname: null, error: null, viewer: { remote: false, email: null, via: null }, tailscale: { installed: false, cli: null, loggedIn: false, url: null, funnel: false } }));
on("GET", "/dashboard", (d) => getDashboard(d));
on("POST", "/timer/start", (d, { body }) => (startTimer(d, Number(body.projectId), body.taskId ?? null), getDashboard(d)));
on("POST", "/timer/pause", (d) => (pauseTimer(d), getDashboard(d)));
on("POST", "/timer/resume", (d) => (resumeTimer(d), getDashboard(d)));
on("POST", "/timer/stop", (d) => (stopTimer(d), getDashboard(d)));
on("POST", "/timer/sleep-pause/dismiss", (d) => getDashboard(d));
on("POST", "/timer/away", (d, { body }) => (reportAway(d, Number(body.from), Number(body.to)), getDashboard(d)));
on("POST", "/timer/away/resolve", (d, { body }) => {
  if (body.action !== "keep" && body.action !== "discard") throw new HttpError(400, "action must be keep or discard");
  resolveAway(d, body.action);
  return getDashboard(d);
});
on("GET", "/summary/weekly", (d) => weeklySummary(d, addDays(startOfWeek(Date.now(), repo.getSettings(d).weekStartsOn), -7)));
on("POST", "/summary/weekly/claim", (d) => claimWeeklySummary(d));
on("GET", "/projects", (d, { query }) => repo.listProjects(d, query.get("all") === "1"));
on("POST", "/projects", (d, { body }) => repo.createProject(d, body));
on("POST", "/projects/reorder", (d, { body }) => (repo.reorderProjects(d, body.ids), { ok: true }));
on("PATCH", "/projects/:id", (d, { params, body }) => repo.updateProject(d, num(params.id), body));
on("DELETE", "/projects/:id", (d, { params }) => {
  if (repo.getTimer(d).projectId === num(params.id)) stopTimer(d);
  repo.deleteProject(d, num(params.id));
  return null;
});
on("GET", "/tasks", (d, { query }) => repo.listTasks(d, { projectId: query.get("projectId") ? Number(query.get("projectId")) : undefined, status: (query.get("status") ?? undefined) as any }));
on("POST", "/tasks", (d, { body }) => repo.createTask(d, body));
on("PATCH", "/tasks/:id", (d, { params, body }) => repo.updateTask(d, num(params.id), body));
on("DELETE", "/tasks/:id", (d, { params }) => (repo.deleteTask(d, num(params.id)), null));
on("POST", "/entries", (d, { body }) => repo.createManualEntry(d, body));
on("DELETE", "/entries/:id", (d, { params }) => (repo.deleteEntry(d, num(params.id)), null));
on("GET", "/analytics", (d, { query }) => {
  const to = query.get("to") ?? dayKey(Date.now());
  const from = query.get("from") ?? to;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new HttpError(400, "from/to must be YYYY-MM-DD and from ≤ to");
  return getAnalytics(d, from, to);
});
on("GET", "/settings", (d) => repo.getSettings(d));
on("PATCH", "/settings", (d, { body }) => repo.updateSettings(d, body));
on("GET", "/data/info", () => ({ path: "In your browser's memory (live demo; reload to start over)" }));
on("POST", "/data/remove-sample", (d) => (removeSampleData(d), { ok: true }));
on("POST", "/data/load-sample", (d) => (removeSampleData(d), seedSampleData(d), { ok: true }));
on("POST", "/data/reset", (d) => (resetAll(d), seedSampleData(d), { ok: true }));
on("GET", "/data/export", (d) => ({ exportedAt: new Date().toISOString(), projects: repo.listProjects(d, true), tasks: repo.listTasks(d), entries: repo.listEntries(d, 0, Date.now() + 1), settings: repo.getSettings(d) }));
on("POST", "/client-log", () => null);

on("GET", "/integrations", (d) => integrations(d));
on("PATCH", "/integrations/claude", (d, { body }) => {
  sources = { ...sources, ...Object.fromEntries(Object.entries(body.sources ?? {}).filter(([, v]) => typeof v === "boolean")) };
  return integrations(d).find((i) => i.id === "claude");
});
on("POST", "/integrations/:id/connect", notInDemo);
on("POST", "/integrations/:id/sync", (d, { params }) => {
  d.prepare("UPDATE integrations SET last_sync_at = ? WHERE id = ?").run(Date.now(), params.id);
  return { ok: true, items: 0 };
});
on("PATCH", "/integrations/:id", notInDemo);
on("POST", "/integrations/:id/disconnect", notInDemo);
on("GET", "/calendar/events", (d, { query }) => listEvents(d, query.get("from") ?? dayKey(Date.now()), query.get("to") ?? query.get("from") ?? dayKey(Date.now())));
on("PATCH", "/calendar/events/:eventId", (d, { params, body }) => linkEvent(d, decodeURIComponent(params.eventId), body.projectId));
on("PATCH", "/email/threads/:threadId", (d, { params, body }) => (updateThread(d, decodeURIComponent(params.threadId), { projectId: body.projectId, done: body.done }), getDashboard(d)));

on("GET", "/ai/preview", (d, { query }) => buildContext(d, sources, { projectId: query.get("projectId") ? Number(query.get("projectId")) : undefined }));
on("GET", "/ai/briefing", (d) => {
  const r = d.prepare("SELECT * FROM ai_results WHERE kind = 'briefing' AND day = ? ORDER BY created_at DESC LIMIT 1").get(dayKey(Date.now())) as any;
  return r ? { id: r.id, day: r.day, content: JSON.parse(r.content), model: r.model, inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd, createdAt: r.created_at } : null;
});
on("POST", "/ai/briefing", notInDemo);
on("GET", "/ai/projects/:id", () => null);
on("POST", "/ai/projects/:id", notInDemo);
on("GET", "/agent/runs", (d) => listRuns(d));
on("GET", "/agent/runs/:id", (d, { params }) => getRun(d, num(params.id)));
on("POST", "/agent/runs", notInDemo);
on("POST", "/agent/actions/:id/reject", (d, { params }) => reject(d, num(params.id)));
on("POST", "/agent/actions/:id/approve", (d, { params, body }) => {
  const id = num(params.id);
  const row = d.prepare("SELECT * FROM agent_actions WHERE id = ?").get(id) as Record<string, any> | undefined;
  if (!row) throw new HttpError(404, "Action not found");
  const a = toAction(row);
  if (a.status === "done" || a.status === "rejected") throw new HttpError(409, "Already decided");
  const now = Date.now();
  // Local actions really run in the demo; anything that would touch Gmail, Calendar or GitHub explains instead.
  if (a.kind === "task_create") {
    const title = typeof body?.edits?.title === "string" ? body.edits.title : String(a.payload.title);
    const t = repo.createTask(d, { projectId: Number(a.payload.projectId), title });
    if (a.payload.makeCurrent) repo.setCurrentTask(d, t.id);
    d.prepare("UPDATE agent_actions SET status = 'done', payload = ?, result = ?, decided_at = ? WHERE id = ?").run(JSON.stringify({ ...a.payload, title }), JSON.stringify({ note: `Added to ${a.payload.project}` }), now, id);
  } else {
    d.prepare("UPDATE agent_actions SET status = 'failed', error = ?, decided_at = ? WHERE id = ?").run("In the installed app this would be saved to your Gmail Drafts. It's not connected in the live demo.", now, id);
  }
  return toAction(d.prepare("SELECT * FROM agent_actions WHERE id = ?").get(id) as Record<string, any>);
});

/** Same contract as fetch('/api' + path): returns the parsed body or throws with the server's error message. */
export async function demoApi<T>(path: string, init?: { method?: string; json?: unknown }): Promise<T> {
  const d = await db();
  const url = new URL(path, "http://demo");
  const method = (init?.method ?? "GET").toUpperCase();
  for (const [m, re, keys, h] of routes) {
    if (m !== method) continue;
    const match = url.pathname.match(re);
    if (!match) continue;
    const params = Object.fromEntries(keys.map((k, i) => [k, match[i + 1]]));
    try {
      return h(d, { params, query: url.searchParams, body: init?.json ?? {} }) as T;
    } catch (e) {
      throw new Error(e instanceof HttpError ? e.message : "Something went wrong in the demo.");
    }
  }
  throw new Error(`Not found: ${method} ${url.pathname}`);
}
