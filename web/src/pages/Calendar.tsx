import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import type { AnalyticsDay, CalendarEvent, Project } from "@shared/types";
import { api, useAnalytics, useApiMutation, useCalendarEvents, useIntegrations } from "../lib/api";
import { addDays, dayKey, fmtDuration, fmtTime } from "../lib/format";
import { Button, Card, Dot, SectionTitle, cn } from "../components/ui";

const DAY = 86_400_000;

/** Milliseconds of each linked, timed event that fall on `day`, per project. */
function scheduledByProject(events: CalendarEvent[], day: Date) {
  const from = day.getTime();
  const to = addDays(day, 1).getTime();
  const out: Record<number, number> = {};
  for (const e of events) {
    if (e.allDay || !e.projectId) continue;
    const ms = Math.max(0, Math.min(e.endAt, to) - Math.max(e.startAt, from));
    if (ms > 0) out[e.projectId] = (out[e.projectId] ?? 0) + ms;
  }
  return out;
}

/**
 * Month grid of tracked time per day, with calendar events overlaid.
 * Click a day to see its events, link them to projects, and compare planned vs. tracked time.
 */
export default function Calendar() {
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [selected, setSelected] = useState<string | null>(dayKey(new Date()));
  const first = new Date(cursor);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const { data } = useAnalytics(dayKey(first), dayKey(last));
  const { data: events = [] } = useCalendarEvents(dayKey(first), dayKey(last));
  const { data: integrations = [] } = useIntegrations();
  const connected = integrations.some((i) => i.category === "calendar" && (i.status === "connected" || i.status === "error"));

  const goalMs = (data?.goalMinutes ?? 180) * 60_000;
  const byDay = new Map(data?.days.map((d) => [d.date, d]));
  const projects = new Map(data?.projects.map((p) => [p.id, p]));
  const eventsByDay = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of events)
      for (let t = new Date(e.startAt).setHours(0, 0, 0, 0); t < e.endAt; t = addDays(new Date(t), 1).getTime()) {
        const k = dayKey(t);
        m.set(k, [...(m.get(k) ?? []), e]);
      }
    return m;
  }, [events]);

  const lead = (first.getDay() + 6) % 7; // Monday-first grid
  const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: last.getDate() }, (_, i) => addDays(first, i))];
  const today = dayKey(new Date());
  const shift = (n: number) => { setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1)); setSelected(null); };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
          <p className="mt-1 text-sm text-muted">Tracked time per day{connected && " with your calendar on top"}. A green ring means the daily goal was hit. Click a day for details.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16} /></Button>
          <span className="w-36 text-center font-medium">{first.toLocaleDateString([], { month: "long", year: "numeric" })}</span>
          <Button variant="ghost" size="icon" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16} /></Button>
        </div>
      </header>

      <div className={cn("grid gap-4", selected && "xl:grid-cols-[1fr_340px]")}>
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
              const dayEvents = eventsByDay.get(k) ?? [];
              return (
                <button key={k} onClick={() => setSelected(selected === k ? null : k)}
                  className={cn("flex min-h-[92px] flex-col rounded-xl border p-2 text-left text-xs transition-colors hover:border-faint/60",
                    k === today ? "border-accent/60" : "border-line", selected === k && "bg-raised/70", hit && "ring-1 ring-good/60")}>
                  <div className="flex justify-between">
                    <span className={cn("tabular", k === today ? "font-semibold text-accent" : "text-muted", future && "opacity-60")}>{d.getDate()}</span>
                    {total > 0 && <span className="tabular font-medium">{fmtDuration(total, { compact: true })}</span>}
                  </div>
                  {dayEvents.length > 0 && (
                    <div className="mt-1 hidden space-y-0.5 sm:block">
                      {dayEvents.slice(0, 2).map((e) => (
                        <div key={e.id} className="flex items-center gap-1 truncate text-[10px] text-muted">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: e.projectId ? projects.get(e.projectId)?.color : "rgb(var(--faint))" }} />
                          <span className="truncate">{e.title}</span>
                        </div>
                      ))}
                      {dayEvents.length > 2 && <div className="text-[10px] text-faint">+{dayEvents.length - 2} more</div>}
                    </div>
                  )}
                  {total > 0 && (
                    <div className="mt-auto flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-raised pt-0" title={parts.map(([pid, ms]) => `${projects.get(+pid)?.name}: ${fmtDuration(ms)}`).join("\n")}>
                      {parts.map(([pid, ms]) => <div key={pid} style={{ width: `${(ms / Math.max(total, goalMs)) * 100}%`, background: projects.get(+pid)?.color }} />)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </Card>

        {selected && (
          <DayPanel
            dayKeyStr={selected}
            day={byDay.get(selected)}
            events={eventsByDay.get(selected) ?? []}
            projects={(data?.projects ?? []).filter((p) => !p.archived)}
            connected={connected}
            onClose={() => setSelected(null)}
          />
        )}
      </div>

      {!connected && (
        <Card className="flex items-start gap-3 p-5 text-sm">
          <CalendarDays size={18} className="mt-0.5 text-muted" />
          <div>
            <p className="font-medium">Connect Google Calendar</p>
            <p className="mt-0.5 text-muted">Meetings and planned work blocks will sit on this grid next to what you actually tracked, so you can compare plan against reality.</p>
            <Link to="/integrations" className="mt-2 inline-block text-xs font-medium text-accent hover:underline">Integrations →</Link>
          </div>
        </Card>
      )}
    </div>
  );
}

function DayPanel({ dayKeyStr, day, events, projects, connected, onClose }: {
  dayKeyStr: string; day?: AnalyticsDay; events: CalendarEvent[]; projects: Project[]; connected: boolean; onClose: () => void;
}) {
  const [y, m, d] = dayKeyStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const link = useApiMutation((v: { id: string; projectId: number | null }) =>
    api(`/calendar/events/${encodeURIComponent(v.id)}`, { method: "PATCH", json: { projectId: v.projectId } }),
  );
  const scheduled = scheduledByProject(events, date);
  const tracked = day?.byProject ?? {};
  const rows = projects
    .map((p) => ({ p, planned: scheduled[p.id] ?? 0, actual: tracked[p.id] ?? 0 }))
    .filter((r) => r.planned || r.actual);
  const max = Math.max(1, ...rows.flatMap((r) => [r.planned, r.actual]));
  const isPast = date.getTime() + DAY <= Date.now();

  return (
    <Card className="h-fit space-y-5 p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="font-semibold">{date.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</p>
          <p className="text-sm text-muted">{fmtDuration(day?.totalMs ?? 0)} tracked</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close day"><X size={15} /></Button>
      </div>

      {rows.length > 0 && (
        <section>
          <SectionTitle>{isPast ? "Planned vs. tracked" : "Planned so far"}</SectionTitle>
          <div className="space-y-3">
            {rows.map(({ p, planned, actual }) => (
              <div key={p.id}>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2"><Dot color={p.color} />{p.name}</span>
                  <span className="tabular text-xs text-muted">{fmtDuration(actual)} <span className="text-faint">/ {fmtDuration(planned)} planned</span></span>
                </div>
                {/* Two thin bars: outline = planned, filled = tracked */}
                <div className="space-y-[2px]">
                  {planned > 0 && <div className="h-1.5 min-w-[4px] rounded-full border" style={{ width: `${(planned / max) * 100}%`, borderColor: p.color }} />}
                  {actual > 0 && <div className="h-1.5 min-w-[4px] rounded-full" style={{ width: `${(actual / max) * 100}%`, background: p.color }} />}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-faint">Outline: time scheduled in linked calendar events. Filled: time you tracked.</p>
        </section>
      )}

      <section>
        <SectionTitle>Events</SectionTitle>
        {!connected ? (
          <p className="text-sm text-muted">Connect a calendar to see events here.</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted">No events.</p>
        ) : (
          <ul className="space-y-2">
            {events.map((e) => (
              <li key={e.id} className="rounded-xl bg-raised/60 px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium leading-snug">{e.title}</p>
                  {e.htmlLink && <a href={e.htmlLink} target="_blank" rel="noreferrer" className="mt-0.5 shrink-0 text-faint hover:text-fg" aria-label="Open in Google Calendar"><ExternalLink size={13} /></a>}
                </div>
                <p className="tabular mt-0.5 text-xs text-muted">{e.allDay ? "All day" : `${fmtTime(e.startAt)} – ${fmtTime(e.endAt)} · ${fmtDuration(e.endAt - e.startAt)}`}</p>
                <div className="mt-2 flex items-center gap-2">
                  <select
                    value={e.projectId ?? ""}
                    onChange={(ev) => link.mutate({ id: e.id, projectId: ev.target.value ? Number(ev.target.value) : null })}
                    aria-label={`Project for ${e.title}`}
                    className="h-7 min-w-0 flex-1 rounded-md border border-line bg-bg px-1.5 text-xs">
                    <option value="">No project</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <span className="shrink-0 text-[10px] text-faint">{e.projectSource === "auto" ? "auto-matched" : e.projectSource === "manual" ? "set by you" : ""}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}
