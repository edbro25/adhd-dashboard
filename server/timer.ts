import type { DB } from "./db";
import { getProject, getTimer, HttpError } from "./repo";
import { MAX_ENTRY_MS } from "./time";
import type { TimerState } from "../shared/types";

// Timer state machine. idle → running ⇄ paused → idle.
// Starting a different project while running/paused stops the current session first.

function save(db: DB, s: TimerState) {
  db.prepare(
    `UPDATE timer_state SET status=?, project_id=?, task_id=?, entry_id=?, session_started_at=?,
     session_accumulated_ms=?, segment_started_at=? WHERE id = 1`,
  ).run(s.status, s.projectId, s.taskId, s.entryId, s.sessionStartedAt, s.sessionAccumulatedMs, s.segmentStartedAt);
}

const IDLE: TimerState = {
  status: "idle",
  projectId: null,
  taskId: null,
  entryId: null,
  sessionStartedAt: null,
  sessionAccumulatedMs: 0,
  segmentStartedAt: null,
};

/** Close the open entry (if any). Returns its duration. */
function closeSegment(db: DB, s: TimerState, now: number): number {
  if (s.status !== "running" || !s.entryId || !s.segmentStartedAt) return 0;
  const end = Math.min(now, s.segmentStartedAt + MAX_ENTRY_MS);
  db.prepare("UPDATE time_entries SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(end, s.entryId);
  return end - s.segmentStartedAt;
}

function openSegment(db: DB, projectId: number, taskId: number | null, now: number): number {
  const info = db
    .prepare("INSERT INTO time_entries (project_id, task_id, started_at, source) VALUES (?, ?, ?, 'timer')")
    .run(projectId, taskId, now);
  return Number(info.lastInsertRowid);
}

export function startTimer(db: DB, projectId: number, taskId: number | null = null, now = Date.now()): TimerState {
  getProject(db, projectId);
  return db.transaction(() => {
    const s = getTimer(db);
    if (s.status === "running" && s.projectId === projectId) return s; // already running — no-op
    if (s.status === "paused" && s.projectId === projectId) return resumeTimer(db, now);
    if (s.status !== "idle") stopTimer(db, now);
    const entryId = openSegment(db, projectId, taskId, now);
    const next: TimerState = {
      status: "running",
      projectId,
      taskId,
      entryId,
      sessionStartedAt: now,
      sessionAccumulatedMs: 0,
      segmentStartedAt: now,
    };
    save(db, next);
    return next;
  })();
}

export function pauseTimer(db: DB, now = Date.now()): TimerState {
  return db.transaction(() => {
    const s = getTimer(db);
    if (s.status !== "running") throw new HttpError(409, "Timer is not running");
    const ms = closeSegment(db, s, now);
    const next: TimerState = { ...s, status: "paused", entryId: null, segmentStartedAt: null, sessionAccumulatedMs: s.sessionAccumulatedMs + ms };
    save(db, next);
    return next;
  })();
}

export function resumeTimer(db: DB, now = Date.now()): TimerState {
  return db.transaction(() => {
    const s = getTimer(db);
    if (s.status !== "paused" || !s.projectId) throw new HttpError(409, "Timer is not paused");
    const entryId = openSegment(db, s.projectId, s.taskId, now);
    const next: TimerState = { ...s, status: "running", entryId, segmentStartedAt: now };
    save(db, next);
    return next;
  })();
}

export function stopTimer(db: DB, now = Date.now()): TimerState {
  return db.transaction(() => {
    const s = getTimer(db);
    closeSegment(db, s, now);
    save(db, IDLE);
    return IDLE;
  })();
}

/** On boot: an open entry older than the cap gets closed so a forgotten timer can't log 3 days. */
export function recoverTimer(db: DB, now = Date.now()) {
  const s = getTimer(db);
  if (s.status === "running" && s.segmentStartedAt && now - s.segmentStartedAt > MAX_ENTRY_MS) stopTimer(db, now);
  // Close any orphan open entries not owned by the timer.
  db.prepare("UPDATE time_entries SET ended_at = MIN(?, started_at + ?) WHERE ended_at IS NULL AND id IS NOT ?").run(
    now,
    MAX_ENTRY_MS,
    getTimer(db).entryId,
  );
}
