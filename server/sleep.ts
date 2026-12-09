// Stop the clock while the Mac isn't running: a timer left running when the Mac sleeps (lid closed, idle sleep),
// shuts down, crashes or runs out of battery is paused at the last moment the Mac was awake. No question to answer.
//
// How it knows: while the Mac sleeps every program is frozen, so the server's 5-second tick arrives minutes late on wake
// (including the brief "dark wakes" macOS does for maintenance). After a shutdown or quit there is no tick at all, so the
// last moment the server was alive is saved every 15 seconds and checked when it starts again.
import type { DB } from "./db";
import { getProject, getTimer } from "./repo";
import { pauseTimer } from "./timer";
import { MIN } from "./time";
import type { SleepPause } from "../shared/types";

/** A gap longer than this between ticks means the Mac was asleep or off (a tick is due every 5 seconds). */
export const SLEEP_GAP_MS = 2 * MIN;
const TICK_MS = 5_000;
const SAVE_EVERY_MS = 15_000;
const ALIVE_KEY = "meta:lastAlive";
const NOTICE_KEY = "meta:sleepPause";

const readMeta = <T>(db: DB, key: string): T | null => {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : null;
};
const writeMeta = (db: DB, key: string, value: unknown) =>
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));

/** Pause a running timer as of `at` (the last moment the Mac was known to be awake) and leave a note for the wake-up nudge. */
export function pauseForSleep(db: DB, at: number): boolean {
  const s = getTimer(db);
  if (s.status !== "running" || !s.projectId || !s.segmentStartedAt) return false;
  const pausedAt = Math.max(at, s.segmentStartedAt); // started after the last saved moment: nothing to count
  pauseTimer(db, pausedAt);
  writeMeta(db, NOTICE_KEY, { projectId: s.projectId, pausedAt } satisfies Omit<SleepPause, "projectName">);
  return true;
}

/** The wake-up nudge, while the timer it paused is still paused (any start, stop or resume makes it moot). */
export function getSleepPause(db: DB): SleepPause | null {
  const n = readMeta<Omit<SleepPause, "projectName">>(db, NOTICE_KEY);
  if (!n) return null;
  const s = getTimer(db);
  if (s.status !== "paused" || s.projectId !== n.projectId) return null;
  try {
    return { ...n, projectName: getProject(db, n.projectId).name };
  } catch {
    return null; // project deleted
  }
}

export function clearSleepPause(db: DB) {
  db.prepare("DELETE FROM settings WHERE key = ?").run(NOTICE_KEY);
}

/**
 * Call once at startup (before anything else touches the timer), then `tick()` every few seconds.
 * Startup: the server was not running since the saved moment; if that's longer than the gap, pause there.
 */
export function createSleepGuard(db: DB, now: () => number = Date.now) {
  const start = now();
  const lastAlive = readMeta<number>(db, ALIVE_KEY);
  if (lastAlive && start - lastAlive > SLEEP_GAP_MS) pauseForSleep(db, lastAlive);
  writeMeta(db, ALIVE_KEY, start);
  let last = start;
  let saved = start;

  return {
    tick() {
      const t = now();
      if (t - last > SLEEP_GAP_MS) pauseForSleep(db, last);
      last = t;
      if (t - saved >= SAVE_EVERY_MS) {
        writeMeta(db, ALIVE_KEY, t);
        saved = t;
      }
    },
    /** Starts the 5-second tick. */
    start() {
      setInterval(() => this.tick(), TICK_MS).unref();
    },
  };
}
