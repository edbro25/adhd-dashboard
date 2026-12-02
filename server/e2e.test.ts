// End-to-end walk through every user-facing API flow (Phases 1–4), on a fresh in-memory database with sample data.
// Nothing here touches the network: integrations and Claude are exercised only where no external call is needed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { seedSampleData } from "./seed";
import { trackedBetween } from "./away";

let db: DB, server: Server, base: string;
const offline = (async () => { throw new Error("network disabled in e2e"); }) as unknown as typeof fetch;

async function api(path: string, init?: RequestInit & { json?: unknown }) {
  const r = await fetch(`${base}/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await r.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body, headers: r.headers };
}
const day = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const today = day(Date.now());

beforeAll(() => {
  db = openDb(":memory:");
  seedSampleData(db);
  const app = express();
  app.use("/api", apiRouter(db, { fetch: offline, env: {} }));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => (server.close(() => r()), server.closeAllConnections())));

describe("Phase 1: dashboard", () => {
  it("serves the dashboard with the five default projects and sample history", async () => {
    const r = await api("/dashboard");
    expect(r.status).toBe(200);
    expect(r.body.projects.map((p: any) => p.project.name)).toEqual(["SPAT", "Walmart", "Wonder Create", "Yankee Clipper", "Coloring Book"]);
    expect(r.body.goalMinutes).toBe(180);
    expect(r.body.date).toBe(today);
    expect(r.body.score).toBeGreaterThanOrEqual(0);
    expect(r.body.score).toBeLessThanOrEqual(100);
    for (const p of r.body.projects) {
      expect(p.weekMs).toBeGreaterThanOrEqual(p.todayMs);
      expect(p.monthMs).toBeGreaterThanOrEqual(0);
      expect(p.lifetimeMs).toBeGreaterThanOrEqual(p.todayMs);
    }
    expect(r.body).toHaveProperty("focus");
    expect(Array.isArray(r.body.timeline)).toBe(true);
    expect(Array.isArray(r.body.recentlyCompleted)).toBe(true);
    expect(Array.isArray(r.body.insights)).toBe(true);
  });

  it("projects: create, validate, edit, reorder, archive, restore, delete", async () => {
    expect((await api("/projects", { method: "POST", json: { name: "" } })).status).toBe(400);
    expect((await api("/projects", { method: "POST", json: { name: "X", color: "red" } })).status).toBe(400);
    const p = (await api("/projects", { method: "POST", json: { name: "Side Quest", color: "#9085e9", dailyGoalMinutes: 20 } })).body;
    expect(p).toMatchObject({ name: "Side Quest", color: "#9085e9", dailyGoalMinutes: 20, archived: false });
    expect((await api(`/projects/${p.id}`, { method: "PATCH", json: { name: "Side Quest 2", dailyGoalMinutes: 0 } })).body.name).toBe("Side Quest 2");
    const ids = (await api("/projects")).body.map((x: any) => x.id);
    await api("/projects/reorder", { method: "POST", json: { ids: [p.id, ...ids.filter((i: number) => i !== p.id)] } });
    expect((await api("/projects")).body[0].id).toBe(p.id);
    await api(`/projects/${p.id}`, { method: "PATCH", json: { archived: true } });
    expect((await api("/projects")).body.some((x: any) => x.id === p.id)).toBe(false);
    expect((await api("/projects?all=1")).body.find((x: any) => x.id === p.id).archived).toBe(true);
    await api(`/projects/${p.id}`, { method: "PATCH", json: { archived: false } });
    expect((await api(`/projects/${p.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/projects/${p.id}`, { method: "PATCH", json: { name: "x" } })).status).toBe(404);
  });

  it("tasks: add, set current, progress to done (next task promoted), reopen, delete", async () => {
    const pid = (await api("/projects")).body[0].id;
    const a = (await api("/tasks", { method: "POST", json: { projectId: pid, title: "E2E task A" } })).body;
    const b = (await api("/tasks", { method: "POST", json: { projectId: pid, title: "E2E task B" } })).body;
    await api(`/tasks/${a.id}`, { method: "PATCH", json: { isCurrent: true } });
    expect((await api("/dashboard")).body.projects.find((r: any) => r.project.id === pid).currentTask.id).toBe(a.id);
    await api(`/tasks/${a.id}`, { method: "PATCH", json: { status: "doing" } });
    const done = (await api(`/tasks/${a.id}`, { method: "PATCH", json: { status: "done" } })).body;
    expect(done.completedAt).toBeTruthy();
    expect((await api("/dashboard")).body.recentlyCompleted[0].id).toBe(a.id);
    expect((await api("/dashboard")).body.projects.find((r: any) => r.project.id === pid).currentTask).not.toBeNull();
    expect((await api(`/tasks/${a.id}`, { method: "PATCH", json: { status: "todo" } })).body.completedAt).toBeNull();
    expect((await api("/tasks?status=done")).body.every((t: any) => t.status === "done")).toBe(true);
    expect((await api("/tasks", { method: "POST", json: { projectId: pid, title: "  " } })).status).toBe(400);
    expect((await api(`/tasks/${b.id}`, { method: "DELETE" })).status).toBe(204);
    await api(`/tasks/${a.id}`, { method: "DELETE" });
  });

  it("timers: start, pause, resume, switch project, stop; totals update", async () => {
    const before = (await api("/dashboard")).body.todayMs;
    const [p1, p2] = (await api("/projects")).body;
    let d = (await api("/timer/start", { method: "POST", json: { projectId: p1.id } })).body;
    expect(d.timer).toMatchObject({ status: "running", projectId: p1.id });
    d = (await api("/timer/pause", { method: "POST" })).body;
    expect(d.timer.status).toBe("paused");
    expect((await api("/timer/pause", { method: "POST" })).status).toBe(409); // not running
    d = (await api("/timer/resume", { method: "POST" })).body;
    expect(d.timer.status).toBe("running");
    d = (await api("/timer/start", { method: "POST", json: { projectId: p2.id } })).body;
    expect(d.timer.projectId).toBe(p2.id);
    expect(db.prepare("SELECT COUNT(*) c FROM time_entries WHERE ended_at IS NULL").get()).toEqual({ c: 1 }); // only one runs
    d = (await api("/timer/stop", { method: "POST" })).body;
    expect(d.timer.status).toBe("idle");
    expect(d.todayMs).toBeGreaterThanOrEqual(before);
    expect((await api("/timer/start", { method: "POST", json: { projectId: 99999 } })).status).toBe(404);
  });

  it("manual entries: add, reject bad ones, delete", async () => {
    const pid = (await api("/projects")).body[0].id;
    const start = Date.now() - 3 * 3600_000;
    const e = (await api("/entries", { method: "POST", json: { projectId: pid, startedAt: start, endedAt: start + 1800_000 } })).body;
    expect(e.source).toBe("manual");
    expect((await api("/entries", { method: "POST", json: { projectId: pid, startedAt: start, endedAt: start - 1 } })).status).toBe(400);
    expect((await api("/entries", { method: "POST", json: { projectId: pid, startedAt: Date.now(), endedAt: Date.now() + 3600_000 } })).status).toBe(400);
    expect((await api(`/entries/${e.id}`, { method: "DELETE" })).status).toBe(204);
  });

  it("analytics: day, week, month, year and custom ranges; validation", async () => {
    const d = new Date();
    const ranges = {
      day: [today, today],
      week: [day(Date.now() - 6 * 86_400_000), today],
      month: [day(new Date(d.getFullYear(), d.getMonth(), 1).getTime()), day(new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime())],
      year: [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`],
      custom: [day(Date.now() - 29 * 86_400_000), today],
    };
    for (const [name, [from, to]] of Object.entries(ranges)) {
      const r = await api(`/analytics?from=${from}&to=${to}`);
      expect(r.status, name).toBe(200);
      const sum = r.body.days.reduce((s: number, x: any) => s + x.totalMs, 0);
      expect(sum, name).toBe(r.body.totals.totalMs);
      const byProject = Object.values(r.body.totals.byProject as Record<string, number>).reduce((s, x) => s + x, 0);
      expect(byProject, name).toBe(r.body.totals.totalMs);
    }
    const last30 = (await api(`/analytics?from=${ranges.custom[0]}&to=${today}`)).body;
    expect(last30.totals.totalMs).toBeGreaterThan(0); // sample history present
    expect(last30.totals.activeDays).toBeGreaterThan(10);
    expect((await api("/analytics?from=2026-13-01&to=2026-01-01")).status).toBe(400);
    expect((await api(`/analytics?from=${today}&to=2020-01-01`)).status).toBe(400);
  });

  it("settings: goal, theme, week start, notifications, validation; nudges respect toggles", async () => {
    expect((await api("/settings", { method: "PATCH", json: { dailyGoalMinutes: 5000 } })).status).toBe(400);
    let s = (await api("/settings", { method: "PATCH", json: { dailyGoalMinutes: 120, theme: "light", weekStartsOn: 0 } })).body;
    expect(s).toMatchObject({ dailyGoalMinutes: 120, theme: "light", weekStartsOn: 0 });
    expect((await api("/dashboard")).body.goalMinutes).toBe(120);
    s = (await api("/settings", { method: "PATCH", json: { notifications: { enabled: false } } })).body;
    expect((await api("/dashboard")).body.insights).toEqual([]);
    await api("/settings", { method: "PATCH", json: { dailyGoalMinutes: 180, theme: "dark", weekStartsOn: 1, notifications: { ...s.notifications, enabled: true } } });
  });

  it("data: export (no secrets), remove and reload sample data", async () => {
    const ex = await api("/data/export");
    expect(ex.headers.get("content-disposition")).toContain("attachment");
    expect(Object.keys(ex.body)).toEqual(["exportedAt", "projects", "tasks", "entries", "settings"]);
    const own = (await api("/entries", { method: "POST", json: { projectId: ex.body.projects[0].id, startedAt: Date.now() - 7200_000, endedAt: Date.now() - 3600_000 } })).body;
    await api("/data/remove-sample", { method: "POST" });
    const after = (await api("/data/export")).body;
    expect(after.entries.some((e: any) => e.id === own.id)).toBe(true); // your own time survives…
    expect(after.entries.every((e: any) => e.source !== "sample")).toBe(true); // …sample history is gone
    expect(after.tasks.length).toBeLessThan(ex.body.tasks.length);
    expect(after.projects.length).toBe(ex.body.projects.length); // projects stay
    await api("/data/load-sample", { method: "POST" });
    expect((await api("/data/export")).body.entries.length).toBeGreaterThan(50);
    expect((await api("/data/info")).body.path).toBe(":memory:");
  });
});

describe("Phase 2: away detection and weekly summary", () => {
  it("away prompt: report, keep, discard", async () => {
    const pid = (await api("/projects")).body[0].id;
    await api("/timer/start", { method: "POST", json: { projectId: pid } });
    db.prepare("UPDATE time_entries SET started_at = ? WHERE ended_at IS NULL").run(Date.now() - 40 * 60_000);
    db.prepare("UPDATE timer_state SET segment_started_at = ?, session_started_at = ?").run(Date.now() - 40 * 60_000, Date.now() - 40 * 60_000);
    let d = (await api("/timer/away", { method: "POST", json: { from: Date.now() - 30 * 60_000, to: Date.now() - 5 * 60_000 } })).body;
    expect(d.away.trackedMs).toBeGreaterThan(24 * 60_000);
    d = (await api("/timer/away/resolve", { method: "POST", json: { action: "keep" } })).body;
    expect(d.away).toBeNull();
    const from = Date.now() - 30 * 60_000;
    const to = Date.now() - 5 * 60_000;
    await api("/timer/away", { method: "POST", json: { from, to } });
    expect(trackedBetween(db, from, to, Date.now()).ms).toBeGreaterThan(24 * 60_000);
    d = (await api("/timer/away/resolve", { method: "POST", json: { action: "discard" } })).body;
    // Measured on the away window itself, not "today": shortly after midnight most of it belongs to yesterday.
    expect(trackedBetween(db, from, to, Date.now()).ms).toBe(0);
    expect(d.timer.status).toBe("running");
    expect((await api("/timer/away/resolve", { method: "POST", json: { action: "maybe" } })).status).toBe(400);
    expect((await api("/timer/away", { method: "POST", json: { from: Date.now(), to: Date.now() + 3600_000 } })).status).toBe(400);
    await api("/timer/stop", { method: "POST" });
  });

  it("weekly summary preview and once-per-week claim", async () => {
    const w = (await api("/summary/weekly")).body;
    expect(w.title).toMatch(/^Last week: /);
    expect(typeof w.body).toBe("string");
    const first = (await api("/summary/weekly/claim", { method: "POST" })).body;
    const second = (await api("/summary/weekly/claim", { method: "POST" })).body;
    expect(second.due).toBe(false);
    if (first.due) expect(first.title).toMatch(/^Last week/);
  });

  it("serves the menu bar panel's data (same dashboard API) and health", async () => {
    expect((await api("/health")).body).toEqual({ ok: true });
  });
});

describe("Phase 3: integrations (local behaviour, no network)", () => {
  it("lists all four integrations with what each would access", async () => {
    const list = (await api("/integrations")).body;
    expect(list.map((i: any) => i.id)).toEqual(["google-calendar", "github", "gmail", "claude"]);
    for (const i of list) {
      expect(i.available).toBe(true);
      expect(i.scopes.length).toBeGreaterThan(0);
      expect(i.status).toBe("disconnected");
    }
    expect(list.find((i: any) => i.id === "google-calendar").missingEnv).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    expect(list.find((i: any) => i.id === "github").missingEnv).toEqual([]);
  });

  it("connect attempts fail clearly without credentials, network or valid tokens", async () => {
    expect((await api("/integrations/google-calendar/connect", { method: "POST", json: {} })).body.error).toMatch(/GOOGLE_CLIENT_ID/);
    expect((await api("/integrations/gmail/connect", { method: "POST", json: {} })).body.error).toMatch(/GOOGLE_CLIENT_ID/);
    expect((await api("/integrations/github/connect", { method: "POST", json: { token: "nope" } })).body.error).toMatch(/doesn't look like/);
    expect((await api("/integrations/claude/connect", { method: "POST", json: { token: "nope" } })).body.error).toMatch(/doesn't look like/);
    expect((await api("/integrations/unknown/connect", { method: "POST" })).status).toBe(404);
  });

  it("calendar events and email threads endpoints work and validate", async () => {
    expect((await api(`/calendar/events?from=${today}&to=${today}`)).body).toEqual([]);
    expect((await api("/calendar/events?from=bad")).status).toBe(400);
    expect((await api("/calendar/events/nope", { method: "PATCH", json: { projectId: 1 } })).status).toBe(404);
    expect((await api("/email/threads/nope", { method: "PATCH", json: { done: true } })).status).toBe(404);
    const d = (await api("/dashboard")).body;
    expect(d.email).toEqual({ connected: false, waiting: [], followUps: [] });
    expect(d.devActivity).toEqual([]);
    expect(d.upcoming).toEqual([]);
  });
});

describe("Phase 4: AI assistant and delegation (local behaviour)", () => {
  it("data-source toggles and preview work before connecting, without marking it connected", async () => {
    let ai = (await api("/integrations")).body.find((i: any) => i.id === "claude");
    expect(ai.ai.sources).toEqual({ tasks: true, calendar: true, email: false, github: true });
    ai = (await api("/integrations/claude", { method: "PATCH", json: { sources: { tasks: false } } })).body;
    expect(ai.ai.sources.tasks).toBe(false);
    expect(ai.status).toBe("disconnected");
    expect((await api("/ai/preview")).body.projects[0]).not.toHaveProperty("openTasks");
    await api("/integrations/claude", { method: "PATCH", json: { sources: { tasks: true } } });
  });

  it("preview shows the payload; nothing runs without a key", async () => {
    const p = (await api("/ai/preview")).body;
    expect(p.projects.length).toBe(5);
    expect(p).not.toHaveProperty("emailWaitingOnYou"); // email off by default
    expect((await api("/ai/briefing")).body).toBeNull();
    expect((await api("/ai/briefing", { method: "POST" })).body.error).toMatch(/add your Claude API key/);
    expect((await api("/ai/projects/1", { method: "POST" })).body.error).toMatch(/add your Claude API key/);
    expect((await api("/agent/runs", { method: "POST", json: { prompt: "do it" } })).body.error).toMatch(/add your Claude API key/);
    expect((await api("/agent/runs")).body).toEqual([]);
    expect((await api("/agent/actions/1/approve", { method: "POST" })).status).toBe(404);
    expect((await api("/dashboard")).body.agentPending).toBe(0);
  });
});
