const MIN = 60_000;

/** 165 min → "2h 45m"; 40 min → "40m"; 0 → "0m" */
export function fmtDuration(ms: number, opts: { compact?: boolean } = {}): string {
  if (ms > 0 && ms < MIN) return "<1m";
  const total = Math.max(0, Math.floor(ms / MIN));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (opts.compact && m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}
/** Hours with one decimal, for big totals: "142.5h" */
export const fmtHours = (ms: number) => `${(ms / 3_600_000).toFixed(ms >= 3_600_000 * 100 ? 0 : 1)}h`;
/** Stopwatch: 1:05:09 / 05:09 */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
export const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function fmtRelative(t: number | null, now = Date.now()): string {
  if (!t) return "Never";
  const d = now - t;
  if (d < MIN) return "Just now";
  if (d < 60 * MIN) return `${Math.floor(d / MIN)}m ago`;
  if (d < 24 * 60 * MIN) return `${Math.floor(d / 60 / MIN)}h ago`;
  const days = Math.floor(d / (24 * 60 * MIN));
  return days === 1 ? "Yesterday" : `${days}d ago`;
}
export const pct = (a: number, b: number) => (b > 0 ? Math.min(999, Math.round((a / b) * 100)) : 0);

export function dayKey(t: number | Date): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function parseDay(k: string): Date {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** The validated categorical palette (passes CVD + contrast checks in dark and light), offered as presets. */
export const PROJECT_COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#0ca30c", "#9085e9", "#e66767"];
