// Local-time day math. Entries are stored in UTC ms; "days" are the machine's local calendar days.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY_MS = 24 * HOUR;
export const MAX_ENTRY_MS = 12 * HOUR; // safety cap for a forgotten timer

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t: number, n: number): number {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}
export function startOfWeek(t: number, weekStartsOn: 0 | 1 = 1): number {
  const d = new Date(startOfDay(t));
  const diff = (d.getDay() - weekStartsOn + 7) % 7;
  d.setDate(d.getDate() - diff);
  return d.getTime();
}
export function startOfMonth(t: number): number {
  const d = new Date(startOfDay(t));
  d.setDate(1);
  return d.getTime();
}
export function startOfYear(t: number): number {
  const d = new Date(startOfDay(t));
  d.setMonth(0, 1);
  return d.getTime();
}
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function parseDayKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Effective end of an entry: open entries run until `now`, capped at MAX_ENTRY_MS. */
export function effectiveEnd(startedAt: number, endedAt: number | null, now: number): number {
  const end = endedAt ?? now;
  return Math.min(end, startedAt + MAX_ENTRY_MS);
}

/** Milliseconds of [start,end) that fall inside [from,to). */
export function overlap(start: number, end: number, from: number, to: number): number {
  return Math.max(0, Math.min(end, to) - Math.max(start, from));
}

/** Split an interval into per-local-day chunks. */
export function splitByDay(start: number, end: number): { day: string; ms: number }[] {
  const out: { day: string; ms: number }[] = [];
  let cursor = start;
  while (cursor < end) {
    const next = Math.min(addDays(startOfDay(cursor), 1), end);
    out.push({ day: dayKey(cursor), ms: next - cursor });
    cursor = next;
  }
  return out;
}
