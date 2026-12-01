// "You were away" periods. The menu bar app watches keyboard/mouse inactivity and reports a period
// when you come back; if tracked time overlaps it, the UI asks whether to keep or discard that time.
import type { DB } from "./db";
import { getTimer, HttpError } from "./repo";
import { MAX_ENTRY_MS, MIN, overlap } from "./time";
import type { AwayPeriod } from "../shared/types";

const MIN_AWAY_MS = MIN; // ignore blips

/** Tracked time inside [from, to) across all entries (open entries run until `now`). */
export function trackedBetween(db: DB, from: number, to: number, now: number): { ms: number; projectId: number | null } {
  const rows = db
    .prepare("SELECT project_id, started_at, ended_at FROM time_entries WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at")
    .all(to, from) as { project_id: number; started_at: number; ended_at: number | null }[];
  let ms = 0;
  let projectId: number | null = null;
  for (const r of rows) {
    const o = overlap(r.started_at, Math.min(r.ended_at ?? now, r.started_at + MAX_ENTRY_MS), from, to);
    if (o > 0) (ms += o), (projectId = r.project_id);
  }
  return { ms, projectId };
}

export function getAway(db: DB, now = Date.now()): AwayPeriod | null {
  const r = db.prepare("SELECT away_from f, away_to t FROM timer_state WHERE id = 1").get() as { f: number | null; t: number | null };
  if (r.f == null || r.t == null) return null;
  const { ms, projectId } = trackedBetween(db, r.f, r.t, now);
  if (ms < MIN_AWAY_MS) {
    clearAway(db); // nothing tracked while away: nothing to ask
    return null;
  }
  return { from: r.f, to: r.t, trackedMs: ms, projectId };
}

function clearAway(db: DB) {
  db.prepare("UPDATE timer_state SET away_from = NULL, away_to = NULL WHERE id = 1").run();
}

/** Record an away period. Overlapping or adjacent reports merge into one prompt. */
export function reportAway(db: DB, from: number, to: number, now = Date.now()): AwayPeriod | null {
  if (!(Number.isFinite(from) && Number.isFinite(to) && to > from)) throw new HttpError(400, "from must be before to");
  if (to > now + MIN) throw new HttpError(400, "Away period can't end in the future");
  if (to - from < MIN_AWAY_MS) return getAway(db, now);
  const cur = db.prepare("SELECT away_from f, away_to t FROM timer_state WHERE id = 1").get() as { f: number | null; t: number | null };
  const merge = cur.f != null && cur.t != null && from <= cur.t + MIN && to >= cur.f - MIN;
  db.prepare("UPDATE timer_state SET away_from = ?, away_to = ? WHERE id = 1").run(merge ? Math.min(from, cur.f!) : from, merge ? Math.max(to, cur.t!) : to);
  return getAway(db, now);
}

export function resolveAway(db: DB, action: "keep" | "discard", now = Date.now()) {
  const away = getAway(db, now);
  if (!away) return;
  db.transaction(() => {
    if (action === "discard") removeInterval(db, away.from, away.to, now);
    clearAway(db);
  })();
}

/**
 * Remove [from, to) from tracked time: entries inside are deleted, entries straddling an edge are trimmed,
 * entries spanning the whole period are split. A running timer keeps running from `to` onwards.
 */
export function removeInterval(db: DB, from: number, to: number, now = Date.now()) {
  const timer = getTimer(db);
  const rows = db
    .prepare("SELECT * FROM time_entries WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?)")
    .all(to, from) as { id: number; project_id: number; task_id: number | null; started_at: number; ended_at: number | null; note: string | null; source: string }[];
  const insert = db.prepare("INSERT INTO time_entries (project_id, task_id, started_at, ended_at, note, source) VALUES (?, ?, ?, ?, ?, ?)");
  let removedFromSession = 0;

  for (const e of rows) {
    const open = e.ended_at === null;
    const end = e.ended_at ?? now;
    if (!open && timer.sessionStartedAt && e.started_at >= timer.sessionStartedAt) removedFromSession += overlap(e.started_at, end, from, to);

    if (e.started_at >= from && end <= to && !open) {
      db.prepare("DELETE FROM time_entries WHERE id = ?").run(e.id);
    } else if (e.started_at < from && (open || end > to)) {
      // Spans the whole period: keep the part before, restart after.
      db.prepare("UPDATE time_entries SET ended_at = ? WHERE id = ?").run(from, e.id);
      const info = insert.run(e.project_id, e.task_id, to, open ? null : e.ended_at, e.note, e.source);
      if (open && timer.entryId === e.id) {
        // The running segment now starts at `to`; the closed part before `from` joins the session total.
        db.prepare("UPDATE timer_state SET entry_id = ?, segment_started_at = ?, session_accumulated_ms = session_accumulated_ms + ? WHERE id = 1").run(
          Number(info.lastInsertRowid), to, from - e.started_at,
        );
      }
    } else if (e.started_at < from) {
      db.prepare("UPDATE time_entries SET ended_at = ? WHERE id = ?").run(from, e.id); // trim the tail
    } else {
      // Starts inside the period and continues after it: trim the head.
      db.prepare("UPDATE time_entries SET started_at = ? WHERE id = ?").run(to, e.id);
      if (open && timer.entryId === e.id) db.prepare("UPDATE timer_state SET segment_started_at = ? WHERE id = 1").run(to);
    }
  }
  if (removedFromSession > 0)
    db.prepare("UPDATE timer_state SET session_accumulated_ms = MAX(0, session_accumulated_ms - ?) WHERE id = 1").run(removedFromSession);
}
