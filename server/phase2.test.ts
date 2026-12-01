import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { createProject, createTask, getTimer, updateSettings, updateTask } from "./repo";
import { startTimer, stopTimer, pauseTimer } from "./timer";
import { reportAway, resolveAway } from "./away";
import { getDashboard } from "./dashboard";
import { claimWeeklySummary, weeklySummary } from "./summary";
import { MIN, HOUR, addDays, startOfWeek } from "./time";

const at = (h: number, m = 0, day = 0) => new Date(2026, 4, 4 + day, h, m).getTime(); // Mon 4 May 2026
const entries = (db: DB) =>
  (db.prepare("SELECT started_at s, ended_at e FROM time_entries ORDER BY s").all() as { s: number; e: number | null }[]).map((r) => [
    new Date(r.s).toTimeString().slice(0, 5),
    r.e ? new Date(r.e).toTimeString().slice(0, 5) : "open",
  ]);

describe("away periods (idle detection)", () => {
  it("discarding removes the away time from a running timer, which keeps running", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "SPAT" });
    startTimer(db, p.id, null, at(9));
    const away = reportAway(db, at(9, 30), at(10), at(10, 5));
    expect(away).toMatchObject({ trackedMs: 30 * MIN, projectId: p.id });
    expect(getDashboard(db, at(10, 5)).away?.trackedMs).toBe(30 * MIN);

    resolveAway(db, "discard", at(10, 5));
    expect(entries(db)).toEqual([["09:00", "09:30"], ["10:00", "open"]]);
    const t = getTimer(db);
    expect(t).toMatchObject({ status: "running", segmentStartedAt: at(10), sessionAccumulatedMs: 30 * MIN });
    expect(getDashboard(db, at(10, 5)).todayMs).toBe(35 * MIN);
    expect(getDashboard(db, at(10, 5)).away).toBeNull();
  });

  it("keeping leaves tracked time untouched", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "SPAT" });
    startTimer(db, p.id, null, at(9));
    reportAway(db, at(9, 30), at(10), at(10, 5));
    resolveAway(db, "keep", at(10, 5));
    expect(entries(db)).toEqual([["09:00", "open"]]);
    expect(getDashboard(db, at(10, 5)).todayMs).toBe(65 * MIN);
  });

  it("trims, splits and deletes closed entries around the period", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    const ins = db.prepare("INSERT INTO time_entries (project_id, started_at, ended_at) VALUES (?, ?, ?)");
    ins.run(p.id, at(8), at(9, 15)); // tail inside → trimmed
    ins.run(p.id, at(9, 20), at(9, 40)); // fully inside → deleted
    ins.run(p.id, at(9, 50), at(10, 30)); // head inside → trimmed
    ins.run(p.id, at(11), at(13)); // outside → untouched
    reportAway(db, at(9), at(10), at(14));
    resolveAway(db, "discard", at(14));
    expect(entries(db)).toEqual([["08:00", "09:00"], ["10:00", "10:30"], ["11:00", "13:00"]]);
  });

  it("splits an entry that spans the whole period", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    db.prepare("INSERT INTO time_entries (project_id, started_at, ended_at) VALUES (?, ?, ?)").run(p.id, at(9), at(12));
    reportAway(db, at(10), at(11), at(13));
    resolveAway(db, "discard", at(13));
    expect(entries(db)).toEqual([["09:00", "10:00"], ["11:00", "12:00"]]);
  });

  it("ignores away periods with no tracked time, blips, and merges overlapping reports", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    expect(reportAway(db, at(9), at(10), at(10))).toBeNull(); // nothing tracked
    startTimer(db, p.id, null, at(10));
    expect(reportAway(db, at(10, 10), at(10, 10, 0) + 30_000, at(10, 11))).toBeNull(); // 30s blip
    reportAway(db, at(10, 20), at(10, 40), at(10, 41));
    const merged = reportAway(db, at(10, 35), at(11), at(11, 1));
    expect(merged).toMatchObject({ from: at(10, 20), to: at(11) });
    expect(() => reportAway(db, at(11), at(12), at(11, 30))).toThrow(/future/);
  });

  it("discard works after the timer was paused or stopped", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A" });
    startTimer(db, p.id, null, at(9));
    reportAway(db, at(9, 30), at(10), at(10));
    pauseTimer(db, at(10, 2));
    stopTimer(db, at(10, 3));
    resolveAway(db, "discard", at(10, 5));
    expect(entries(db)).toEqual([["09:00", "09:30"], ["10:00", "10:02"]]);
  });
});

describe("weekly summary", () => {
  function seedWeek(db: DB) {
    const spat = createProject(db, { name: "SPAT" });
    const cb = createProject(db, { name: "Coloring Book" });
    const ins = db.prepare("INSERT INTO time_entries (project_id, started_at, ended_at) VALUES (?, ?, ?)");
    // Week of Mon 4 May: SPAT 3h on Mon + 3h Tue, Coloring Book 40m Wed. Week before: 2h.
    ins.run(spat.id, at(9), at(12));
    ins.run(spat.id, at(9, 0, 1), at(12, 0, 1));
    ins.run(cb.id, at(9, 0, 2), at(9, 40, 2));
    ins.run(spat.id, at(9, 0, -7), at(11, 0, -7));
    const t = createTask(db, { projectId: spat.id, title: "ship" });
    updateTask(db, t.id, { status: "done" });
    db.prepare("UPDATE tasks SET completed_at = ?").run(at(15, 0, 1));
  }

  it("summarises real tracked data", () => {
    const db = openDb(":memory:");
    seedWeek(db);
    const s = weeklySummary(db, at(0), at(10, 0, 7));
    expect(s.title).toBe("Last week: 6h 40m tracked");
    expect(s.body).toBe("Goal hit 2 of 7 days. Most: SPAT 6h. Least: Coloring Book 40m. 1 task done. +4h 40m vs. the week before.");
  });

  it("is claimed once per week, from 9:00 on the first day of the week", () => {
    const db = openDb(":memory:");
    seedWeek(db);
    const nextMonday = startOfWeek(at(10, 0, 7), 1);
    expect(claimWeeklySummary(db, nextMonday + 8 * HOUR).due).toBe(false); // before 9:00
    const first = claimWeeklySummary(db, nextMonday + 9 * HOUR + 5 * MIN);
    expect(first).toMatchObject({ due: true, weekOf: "2026-05-04" });
    expect(claimWeeklySummary(db, nextMonday + 10 * HOUR).due).toBe(false); // already sent
    expect(claimWeeklySummary(db, addDays(nextMonday, 7) + 9 * HOUR + MIN).due).toBe(true); // the following week
  });

  it("respects the setting", () => {
    const db = openDb(":memory:");
    seedWeek(db);
    updateSettings(db, { notifications: { types: { weeklySummary: false } } as any });
    expect(claimWeeklySummary(db, startOfWeek(at(10, 0, 7), 1) + 10 * HOUR).due).toBe(false);
  });
});
