import type { DB } from "./db";
import { getSettings, listEntries, listProjects } from "./repo";
import { addDays, dayKey, effectiveEnd, MIN, parseDayKey, splitByDay } from "./time";
import type { AnalyticsData, AnalyticsDay, TimeEntry } from "../shared/types";

/**
 * Aggregate real tracked entries into per-day buckets over [from, to] (inclusive local dates).
 * Week/month/year views on the client roll these days up; the server stays one simple shape.
 */
export function aggregate(
  entries: TimeEntry[],
  completedTaskTimes: number[],
  fromKey: string,
  toKey: string,
  now: number,
): AnalyticsDay[] {
  const from = parseDayKey(fromKey);
  const toExclusive = addDays(parseDayKey(toKey), 1);
  const days = new Map<string, AnalyticsDay>();
  for (let d = from; d < toExclusive; d = addDays(d, 1))
    days.set(dayKey(d), { date: dayKey(d), totalMs: 0, byProject: {}, tasksCompleted: 0, sessions: 0, longestSessionMs: 0 });

  for (const e of entries) {
    const start = Math.max(e.startedAt, from);
    const end = Math.min(effectiveEnd(e.startedAt, e.endedAt, now), toExclusive);
    if (end <= start) continue;
    const sessionDay = days.get(dayKey(e.startedAt));
    const dur = effectiveEnd(e.startedAt, e.endedAt, now) - e.startedAt;
    if (sessionDay) {
      sessionDay.sessions++;
      sessionDay.longestSessionMs = Math.max(sessionDay.longestSessionMs, dur);
    }
    for (const chunk of splitByDay(start, end)) {
      const day = days.get(chunk.day);
      if (!day) continue;
      day.totalMs += chunk.ms;
      day.byProject[e.projectId] = (day.byProject[e.projectId] ?? 0) + chunk.ms;
    }
  }
  for (const t of completedTaskTimes) {
    const day = days.get(dayKey(t));
    if (day) day.tasksCompleted++;
  }
  return [...days.values()];
}

export function getAnalytics(db: DB, fromKey: string, toKey: string, now = Date.now()): AnalyticsData {
  const settings = getSettings(db);
  const from = parseDayKey(fromKey);
  const to = addDays(parseDayKey(toKey), 1);
  const entries = listEntries(db, from, to);
  const completed = (db.prepare("SELECT completed_at c FROM tasks WHERE completed_at >= ? AND completed_at < ?").all(from, to) as { c: number }[]).map((r) => r.c);
  const days = aggregate(entries, completed, fromKey, toKey, now);

  const byProject: Record<number, number> = {};
  let totalMs = 0, tasksCompleted = 0, sessions = 0, activeDays = 0, goalDays = 0, longestSessionMs = 0;
  const goalMs = settings.dailyGoalMinutes * MIN;
  for (const d of days) {
    totalMs += d.totalMs;
    tasksCompleted += d.tasksCompleted;
    sessions += d.sessions;
    longestSessionMs = Math.max(longestSessionMs, d.longestSessionMs);
    if (d.totalMs > 0) activeDays++;
    if (goalMs > 0 && d.totalMs >= goalMs) goalDays++;
    for (const [pid, ms] of Object.entries(d.byProject)) byProject[+pid] = (byProject[+pid] ?? 0) + ms;
  }
  return {
    from: fromKey,
    to: toKey,
    goalMinutes: settings.dailyGoalMinutes,
    projects: listProjects(db, true),
    days,
    totals: { totalMs, byProject, tasksCompleted, sessions, activeDays, goalDays, avgDailyMs: days.length ? totalMs / days.length : 0, longestSessionMs },
  };
}
