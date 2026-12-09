import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { createProject, getTimer } from "./repo";
import { resumeTimer, startTimer, stopTimer } from "./timer";
import { createSleepGuard, clearSleepPause, getSleepPause, SLEEP_GAP_MS } from "./sleep";
import { getDashboard } from "./dashboard";
import { reportAway, getAway } from "./away";

const MIN = 60_000;
const HOUR = 60 * MIN;
let db: DB;
let t: number;
let pid: number;
const clock = () => t;
const entries = () => db.prepare("SELECT started_at s, ended_at e FROM time_entries ORDER BY id").all() as { s: number; e: number | null }[];
/** Run the 5-second tick for `ms` of awake time. */
function awake(guard: { tick(): void }, ms: number) {
  for (let left = ms; left > 0; left -= 5_000) {
    t += Math.min(5_000, left);
    guard.tick();
  }
}

beforeEach(() => {
  db = openDb(":memory:");
  pid = createProject(db, { name: "SPAT" }).id;
  t = new Date(2026, 11, 8, 21, 7).getTime(); // Tue 9:07 pm
});

describe("the clock stops while the Mac sleeps", () => {
  it("lid closed overnight: pauses at the last awake moment, ignores dark wakes, and nudges on wake", () => {
    const guard = createSleepGuard(db, clock);
    startTimer(db, pid, null, t);
    awake(guard, 67 * MIN); // works until 10:14 pm
    const lidClosed = t;

    // macOS wakes briefly every ~15 minutes for maintenance: the program runs a moment, then sleeps again.
    for (let i = 0; i < 40; i++) {
      t += 15 * MIN;
      guard.tick();
    }
    expect(getTimer(db).status).toBe("paused");
    expect(entries()).toEqual([{ s: lidClosed - 67 * MIN, e: lidClosed }]); // 1 h 07 counted, not the night

    // Morning: lid opens.
    t = new Date(2026, 11, 9, 8, 22).getTime();
    guard.tick();
    const d = getDashboard(db, t);
    expect(d.sleepPause).toMatchObject({ projectId: pid, projectName: "SPAT", pausedAt: lidClosed });
    expect(d.todayMs).toBe(0); // the 0% you expected

    // One tap resumes from now, and the nudge goes away.
    resumeTimer(db, t);
    clearSleepPause(db);
    expect(getSleepPause(db)).toBeNull();
    expect(entries().at(-1)).toEqual({ s: t, e: null });
  });

  it("shutdown, quit or a flat battery: on the next start the timer is paused at the last saved moment", () => {
    let guard = createSleepGuard(db, clock);
    startTimer(db, pid, null, t);
    awake(guard, 30 * MIN + 7_000); // last saved at most 15 s before it went down
    const down = t;
    t += 9 * HOUR; // nothing runs
    guard = createSleepGuard(db, clock); // server starts again
    expect(getTimer(db).status).toBe("paused");
    const [e] = entries();
    expect(e.e).toBeGreaterThanOrEqual(down - 15_000);
    expect(e.e).toBeLessThanOrEqual(down);
    expect(getSleepPause(db)).toMatchObject({ projectName: "SPAT" });
  });

  it("a quick restart or a short blip doesn't pause anything", () => {
    let guard = createSleepGuard(db, clock);
    startTimer(db, pid, null, t);
    awake(guard, 10 * MIN);
    t += 30_000; // app restarted (an update): back within the gap
    guard = createSleepGuard(db, clock);
    t += SLEEP_GAP_MS - 5_000; // a slow tick, still under the gap
    guard.tick();
    expect(getTimer(db).status).toBe("running");
    expect(getSleepPause(db)).toBeNull();
  });

  it("never counts negative time: a timer started after the last saved moment is paused where it started", () => {
    const guard = createSleepGuard(db, clock);
    awake(guard, 20_000); // saved at +15 s
    startTimer(db, pid, null, t); // started at +20 s, then the Mac shut down at once
    t += HOUR;
    createSleepGuard(db, clock);
    expect(entries()).toEqual([{ s: t - HOUR, e: t - HOUR }]);
    void guard;
  });

  it("only pauses a running timer; paused or stopped timers are left alone, and the nudge only shows while still paused", () => {
    const guard = createSleepGuard(db, clock);
    startTimer(db, pid, null, t);
    stopTimer(db, t + MIN);
    awake(guard, MIN);
    t += 8 * HOUR;
    guard.tick();
    expect(getTimer(db).status).toBe("idle");
    expect(getSleepPause(db)).toBeNull();

    startTimer(db, pid, null, t);
    t += 8 * HOUR;
    guard.tick();
    expect(getSleepPause(db)).not.toBeNull();
    stopTimer(db, t); // you stopped it from the dashboard instead of Resume
    expect(getSleepPause(db)).toBeNull();
  });

  it("no more 'you were away' question for the sleep itself: nothing was tracked during it", () => {
    const guard = createSleepGuard(db, clock);
    startTimer(db, pid, null, t);
    awake(guard, 30 * MIN);
    const slept = t;
    t += 8 * HOUR;
    guard.tick();
    reportAway(db, slept, t, t); // the menu bar app reports the sleep as an away period on wake
    expect(getAway(db, t)).toBeNull();
  });
});
