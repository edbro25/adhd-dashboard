import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import { createProject, createTask, getTimer, updateTask, listTasks } from "./repo";
import { pauseTimer, resumeTimer, startTimer, stopTimer } from "./timer";
import { getDashboard, computeFocus, computeScore } from "./dashboard";
import { aggregate } from "./analytics";
import { splitByDay, MIN, HOUR, dayKey } from "./time";
import type { Project } from "../shared/types";

const day = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const proj = (id: number, name = `P${id}`): Project => ({ id, name, color: "#000000", dailyGoalMinutes: 0, sortOrder: id, archived: false, createdAt: 0 });

describe("time", () => {
  it("splits an entry across local midnight", () => {
    const parts = splitByDay(day(2026, 3, 1, 23, 30), day(2026, 3, 2, 0, 45));
    expect(parts).toEqual([
      { day: "2026-03-01", ms: 30 * MIN },
      { day: "2026-03-02", ms: 45 * MIN },
    ]);
  });
});

describe("timer state machine", () => {
  it("start → pause → resume → stop records two entries and one session", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "SPAT" });
    const t0 = day(2026, 5, 4, 9);
    startTimer(db, p.id, null, t0);
    pauseTimer(db, t0 + 20 * MIN);
    expect(getTimer(db)).toMatchObject({ status: "paused", sessionAccumulatedMs: 20 * MIN });
    resumeTimer(db, t0 + 30 * MIN);
    stopTimer(db, t0 + 55 * MIN);
    const entries = db.prepare("SELECT started_at s, ended_at e FROM time_entries ORDER BY s").all() as any[];
    expect(entries.map((e) => (e.e - e.s) / MIN)).toEqual([20, 25]);
    expect(getTimer(db).status).toBe("idle");
  });

  it("starting another project stops the running one", () => {
    const db = openDb(":memory:");
    const a = createProject(db, { name: "A" });
    const b = createProject(db, { name: "B" });
    const t0 = day(2026, 5, 4, 9);
    startTimer(db, a.id, null, t0);
    startTimer(db, b.id, null, t0 + 10 * MIN);
    const open = db.prepare("SELECT project_id FROM time_entries WHERE ended_at IS NULL").all() as any[];
    expect(open).toEqual([{ project_id: b.id }]);
    expect(getTimer(db).projectId).toBe(b.id);
  });
});

describe("dashboard", () => {
  it("sums today's time against the combined 3h goal", () => {
    const db = openDb(":memory:");
    const ids = ["SPAT", "Walmart", "Wonder Create", "Yankee Clipper", "Coloring Book"].map((n) => createProject(db, { name: n }).id);
    const mins = [45, 35, 40, 20, 25];
    const t0 = day(2026, 5, 4, 8);
    let c = t0;
    ids.forEach((id, i) => {
      db.prepare("INSERT INTO time_entries (project_id, started_at, ended_at) VALUES (?, ?, ?)").run(id, c, c + mins[i] * MIN);
      c += mins[i] * MIN;
    });
    const d = getDashboard(db, day(2026, 5, 4, 14));
    expect(d.todayMs / MIN).toBe(165);
    expect(d.goalMinutes).toBe(180);
    expect(Math.round((d.todayMs / (d.goalMinutes * MIN)) * 100)).toBe(92);
    expect(d.focus?.projectId).toBe(ids[3]); // Yankee Clipper: 20 of 36
    expect(d.focus?.minutes).toBe(15); // capped by the 15 min left overall
  });

  it("counts a running timer live", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    startTimer(db, p.id, null, day(2026, 5, 4, 9));
    expect(getDashboard(db, day(2026, 5, 4, 9, 30)).todayMs).toBe(30 * MIN);
  });
});

describe("Today's Focus", () => {
  it("prefers an untouched project", () => {
    const rows = [
      { project: proj(1), todayMs: 45 * MIN, lastActivityAt: 1 },
      { project: proj(2), todayMs: 20 * MIN, lastActivityAt: 1 },
      { project: proj(3), todayMs: 0, lastActivityAt: 1 },
    ];
    const f = computeFocus(rows, 180, 65 * MIN);
    expect(f).toMatchObject({ projectId: 3, minutes: 60 });
    expect(f?.reason).toContain("haven't started");
  });
  it("returns null once the goal is met", () => {
    expect(computeFocus([{ project: proj(1), todayMs: 200 * MIN, lastActivityAt: 1 }], 180, 200 * MIN)).toBeNull();
  });
  it("score blends goal and coverage", () => {
    expect(computeScore(180 * MIN, 180, 5, 5).score).toBe(100);
    expect(computeScore(90 * MIN, 180, 1, 5).score).toBe(Math.round(37.5 + 5));
  });
});

describe("analytics", () => {
  it("buckets entries per day and project, splitting at midnight", () => {
    const days = aggregate(
      [
        { id: 1, projectId: 1, taskId: null, startedAt: day(2026, 3, 1, 23), endedAt: day(2026, 3, 2, 1), note: null, source: "timer" },
        { id: 2, projectId: 2, taskId: null, startedAt: day(2026, 3, 2, 9), endedAt: day(2026, 3, 2, 10), note: null, source: "timer" },
      ],
      [day(2026, 3, 2, 12)],
      "2026-03-01",
      "2026-03-03",
      day(2026, 3, 4),
    );
    expect(days.map((d) => [d.date, d.totalMs / HOUR])).toEqual([["2026-03-01", 1], ["2026-03-02", 2], ["2026-03-03", 0]]);
    expect(days[1].byProject).toEqual({ 1: HOUR, 2: HOUR });
    expect(days[1].tasksCompleted).toBe(1);
    expect(days[0].sessions).toBe(1);
    expect(dayKey(day(2026, 3, 2))).toBe("2026-03-02");
  });
});

describe("tasks", () => {
  it("completing the current task promotes the next open one", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    const t1 = createTask(db, { projectId: p.id, title: "one" });
    const t2 = createTask(db, { projectId: p.id, title: "two" });
    expect(t1.isCurrent).toBe(true);
    updateTask(db, t1.id, { status: "done" });
    expect(listTasks(db).find((t) => t.id === t2.id)?.isCurrent).toBe(true);
  });
});

describe("profile settings", () => {
  it("saves your name and the assistant's persona, cleaned, and nudges use its voice", async () => {
    const { openDb } = await import("./db");
    const { getSettings, updateSettings } = await import("./repo");
    const { buildInsights } = await import("./dashboard");
    const db = openDb(":memory:");
    expect(getSettings(db).profile).toEqual({ name: "", assistantName: "Juno", assistantEmoji: "🦉", assistantAvatar: "", personality: "calm" });
    updateSettings(db, { profile: { name: " Ed ", personality: "cheerful" } as never });
    expect(getSettings(db).profile).toMatchObject({ name: "Ed", assistantName: "Juno", personality: "cheerful" });
    updateSettings(db, { profile: { assistantName: "Pip" } as never }); // partial update keeps the rest
    expect(getSettings(db).profile).toMatchObject({ name: "Ed", assistantName: "Pip", personality: "cheerful" });
    const insights = buildInsights(getSettings(db), [], 200 * 60_000, null, false, 0, new Date().setHours(13, 0, 0, 0));
    expect(insights.find((i) => i.kind === "goalReached")?.message).toBe("You hit your daily goal, Ed! 🎉 Anything more is a bonus.");
  });
});

describe("assistant avatar photo", () => {
  it("saves a valid photo, refuses anything else with a clear message, and never sends it to the AI", async () => {
    const { openDb } = await import("./db");
    const { getSettings, updateSettings } = await import("./repo");
    const { buildContext } = await import("./ai/context");
    const db = openDb(":memory:");
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    updateSettings(db, { profile: { name: "Ed", assistantAvatar: png } as never });
    expect(getSettings(db).profile.assistantAvatar).toBe(png);
    expect(() => updateSettings(db, { profile: { assistantAvatar: "data:image/svg+xml;base64,PHN2Zz4=" } as never })).toThrow(/PNG, JPEG or WebP/);
    expect(getSettings(db).profile.assistantAvatar).toBe(png); // unchanged after a refused upload
    updateSettings(db, { profile: { assistantAvatar: "" } as never });
    expect(getSettings(db).profile.assistantAvatar).toBe(""); // remove photo
    updateSettings(db, { profile: { assistantAvatar: png } as never });
    expect(JSON.stringify(buildContext(db, { tasks: true, calendar: true, github: true, email: true }))).not.toContain("base64");
  });
});
