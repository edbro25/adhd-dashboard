import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useAnalytics } from "../lib/api";
import { addDays, dayKey, fmtDuration } from "../lib/format";
import { Button, Card, Dot, cn } from "../components/ui";

/** Phase 1: a month view of *tracked* time. Phase 3 overlays Google Calendar events on the same grid. */
export default function Calendar() {
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const first = new Date(cursor);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const { data } = useAnalytics(dayKey(first), dayKey(last));
  const goalMs = (data?.goalMinutes ?? 180) * 60_000;
  const byDay = new Map(data?.days.map((d) => [d.date, d]));
  const projects = new Map(data?.projects.map((p) => [p.id, p]));
  const lead = (first.getDay() + 6) % 7; // Monday-first grid
  const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: last.getDate() }, (_, i) => addDays(first, i))];
  const today = dayKey(new Date());
  const shift = (n: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
          <p className="mt-1 text-sm text-muted">Tracked time per day. A green ring means the daily goal was hit.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16} /></Button>
          <span className="w-36 text-center font-medium">{first.toLocaleDateString([], { month: "long", year: "numeric" })}</span>
          <Button variant="ghost" size="icon" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16} /></Button>
        </div>
      </header>
      <Card className="p-3 sm:p-4">
        <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-[11px] uppercase tracking-wider text-faint">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const k = dayKey(d);
            const day = byDay.get(k);
            const total = day?.totalMs ?? 0;
            const hit = total >= goalMs && goalMs > 0;
            const future = k > today;
            const parts = Object.entries(day?.byProject ?? {}).sort((a, b) => b[1] - a[1]);
            return (
              <div key={k} className={cn("flex min-h-[84px] flex-col rounded-xl border p-2 text-xs", k === today ? "border-accent/60" : "border-line", future && "opacity-40", hit && "ring-1 ring-good/60")}>
                <div className="flex justify-between">
                  <span className={cn("tabular", k === today ? "font-semibold text-accent" : "text-muted")}>{d.getDate()}</span>
                  {total > 0 && <span className="tabular font-medium">{fmtDuration(total, { compact: true })}</span>}
                </div>
                {total > 0 && (
                  <>
                    <div className="mt-auto flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-raised" title={parts.map(([pid, ms]) => `${projects.get(+pid)?.name}: ${fmtDuration(ms)}`).join("\n")}>
                      {parts.map(([pid, ms]) => <div key={pid} style={{ width: `${(ms / Math.max(total, goalMs)) * 100}%`, background: projects.get(+pid)?.color }} />)}
                    </div>
                    <div className="mt-1.5 hidden flex-wrap gap-1 sm:flex">
                      {parts.slice(0, 3).map(([pid]) => <Dot key={pid} color={projects.get(+pid)?.color ?? "#888"} size={6} />)}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Card>
      <Card className="flex items-start gap-3 p-5 text-sm">
        <CalendarDays size={18} className="mt-0.5 text-muted" />
        <div>
          <p className="font-medium">Google Calendar comes in Phase 3</p>
          <p className="mt-0.5 text-muted">Meetings and planned work blocks will sit on this grid next to what you actually tracked, so you can compare plan against reality.</p>
          <Link to="/integrations" className="mt-2 inline-block text-xs font-medium text-accent hover:underline">Integrations →</Link>
        </div>
      </Card>
    </div>
  );
}
