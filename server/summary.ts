// Weekly summary: a short recap of last week, delivered once as a notification by the menu bar app.
import type { DB } from "./db";
import { getAnalytics } from "./analytics";
import { getMeta, getSettings, setMeta } from "./repo";
import { inQuietHours } from "./dashboard";
import { addDays, dayKey, HOUR, MIN, startOfWeek } from "./time";

const fmt = (ms: number) => {
  const m = Math.round(ms / MIN);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}m` : ""}`;
};

/** Summary of the week starting `weekStart` (local midnight). Real tracked data only. */
export function weeklySummary(db: DB, weekStart: number, now = Date.now()) {
  const from = dayKey(weekStart);
  const to = dayKey(addDays(weekStart, 6));
  const a = getAnalytics(db, from, to, now);
  const prev = getAnalytics(db, dayKey(addDays(weekStart, -7)), dayKey(addDays(weekStart, -1)), now);
  const names = new Map(a.projects.map((p) => [p.id, p.name]));
  const ranked = Object.entries(a.totals.byProject).filter(([, ms]) => ms > 0).sort((x, y) => y[1] - x[1]);

  const title = a.totals.totalMs > 0 ? `Last week: ${fmt(a.totals.totalMs)} tracked` : "Last week: no time tracked";
  const parts: string[] = [];
  if (a.totals.totalMs > 0) {
    parts.push(`Goal hit ${a.totals.goalDays} of 7 days.`);
    if (ranked.length) parts.push(`Most: ${names.get(+ranked[0][0])} ${fmt(ranked[0][1])}.`);
    if (ranked.length > 1) parts.push(`Least: ${names.get(+ranked[ranked.length - 1][0])} ${fmt(ranked[ranked.length - 1][1])}.`);
    if (a.totals.tasksCompleted) parts.push(`${a.totals.tasksCompleted} task${a.totals.tasksCompleted === 1 ? "" : "s"} done.`);
    const diff = a.totals.totalMs - prev.totals.totalMs;
    if (prev.totals.totalMs > 0 && Math.abs(diff) >= 30 * MIN) parts.push(`${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff))} vs. the week before.`);
  } else {
    parts.push("A fresh week is a fresh start. Pick one project and press Start.");
  }
  return { title, body: parts.join(" "), weekOf: from, totalMs: a.totals.totalMs };
}

/**
 * Called by the menu bar app on every poll. Returns the summary exactly once per week:
 * from 9:00 on the first day of the week, outside quiet hours, when enabled.
 */
export function claimWeeklySummary(db: DB, now = Date.now()): { due: false } | ({ due: true } & ReturnType<typeof weeklySummary>) {
  const s = getSettings(db);
  if (!s.notifications.enabled || !s.notifications.types.weeklySummary) return { due: false };
  const thisWeek = startOfWeek(now, s.weekStartsOn);
  if (now < thisWeek + 9 * HOUR || inQuietHours(s, now)) return { due: false };
  const lastWeek = addDays(thisWeek, -7);
  const key = dayKey(lastWeek);
  if (getMeta(db, "weeklySummarySent") === key) return { due: false };
  // Nothing to summarise before the user's first tracked entry.
  const first = db.prepare("SELECT MIN(started_at) t FROM time_entries").get() as { t: number | null };
  if (!first.t || first.t >= thisWeek) return { due: false };
  setMeta(db, "weeklySummarySent", key);
  return { due: true, ...weeklySummary(db, lastWeek, now) };
}
