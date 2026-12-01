import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, Table2, BarChart3 } from "lucide-react";
import type { AnalyticsData, AnalyticsDay, Project } from "@shared/types";
import { useAnalytics, useSettings } from "../lib/api";
import { addDays, dayKey, fmtDuration, fmtHours, parseDay, pct } from "../lib/format";
import { Button, Card, Dot, Input, Segmented, SectionTitle, cn } from "../components/ui";

type View = "day" | "week" | "month" | "year" | "custom";
type Bucket = { key: string; label: string; full: string; totalMs: number; byProject: Record<number, number>; tasks: number; days: number; goalDays: number };

function rangeFor(view: View, anchor: Date, weekStartsOn: number, custom: { from: string; to: string }) {
  const a = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (view === "day") return { from: a, to: a };
  if (view === "week") { const s = addDays(a, -((a.getDay() - weekStartsOn + 7) % 7)); return { from: s, to: addDays(s, 6) }; }
  if (view === "month") return { from: new Date(a.getFullYear(), a.getMonth(), 1), to: new Date(a.getFullYear(), a.getMonth() + 1, 0) };
  if (view === "year") return { from: new Date(a.getFullYear(), 0, 1), to: new Date(a.getFullYear(), 11, 31) };
  return { from: parseDay(custom.from), to: parseDay(custom.to) };
}

function bucketize(days: AnalyticsDay[], mode: "day" | "month", goalMs: number): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const d of days) {
    const dt = parseDay(d.date);
    const key = mode === "day" ? d.date : d.date.slice(0, 7);
    const b = map.get(key) ?? {
      key,
      label: mode === "day" ? (days.length <= 7 ? dt.toLocaleDateString([], { weekday: "short" }) : String(dt.getDate())) : dt.toLocaleDateString([], { month: "short" }),
      full: mode === "day" ? dt.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }) : dt.toLocaleDateString([], { month: "long", year: "numeric" }),
      totalMs: 0, byProject: {}, tasks: 0, days: 0, goalDays: 0,
    };
    b.totalMs += d.totalMs; b.tasks += d.tasksCompleted; b.days++;
    if (goalMs > 0 && d.totalMs >= goalMs) b.goalDays++;
    for (const [p, ms] of Object.entries(d.byProject)) b.byProject[+p] = (b.byProject[+p] ?? 0) + ms;
    map.set(key, b);
  }
  return [...map.values()];
}

export default function Analytics() {
  const { data: settings } = useSettings();
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(new Date());
  const [custom, setCustom] = useState({ from: dayKey(addDays(new Date(), -29)), to: dayKey(new Date()) });
  const [asTable, setAsTable] = useState(false);
  const { from, to } = rangeFor(view, anchor, settings?.weekStartsOn ?? 1, custom);
  const q = useAnalytics(dayKey(from), dayKey(to));
  const data = q.data;

  const shift = (n: number) => {
    const d = new Date(anchor);
    if (view === "day") d.setDate(d.getDate() + n);
    if (view === "week") d.setDate(d.getDate() + 7 * n);
    if (view === "month") d.setMonth(d.getMonth() + n, 1);
    if (view === "year") d.setFullYear(d.getFullYear() + n);
    setAnchor(d);
  };
  const title =
    view === "day" ? from.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })
    : view === "week" ? `${from.toLocaleDateString([], { month: "short", day: "numeric" })} – ${to.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`
    : view === "month" ? from.toLocaleDateString([], { month: "long", year: "numeric" })
    : view === "year" ? String(from.getFullYear()) : "Custom range";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
        <Segmented value={view} onChange={setView} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }, { value: "custom", label: "Custom" }]} />
      </header>
      <div className="flex flex-wrap items-center gap-2">
        {view === "custom" ? (
          <>
            <Input type="date" className="w-40" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} aria-label="From" />
            <span className="text-muted">→</span>
            <Input type="date" className="w-40" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} aria-label="To" />
          </>
        ) : (
          <>
            <Button variant="ghost" size="icon" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft size={16} /></Button>
            <span className="min-w-[200px] text-center font-medium">{title}</span>
            <Button variant="ghost" size="icon" onClick={() => shift(1)} aria-label="Next" disabled={dayKey(to) >= dayKey(new Date())}><ChevronRight size={16} /></Button>
            <Button variant="ghost" size="sm" onClick={() => setAnchor(new Date())}>Today</Button>
          </>
        )}
      </div>
      {!data ? <div className="h-96 animate-pulse rounded-2xl bg-raised" /> : <Report data={data} view={view} asTable={asTable} setAsTable={setAsTable} />}
    </div>
  );
}

function Report({ data, view, asTable, setAsTable }: { data: AnalyticsData; view: View; asTable: boolean; setAsTable: (v: boolean) => void }) {
  const goalMs = data.goalMinutes * 60_000;
  const t = data.totals;
  const todayKey = dayKey(new Date());
  // Count days from the first tracked day (not Jan 1) up to today, so averages aren't diluted by pre-history.
  const firstTracked = data.days.find((d) => d.totalMs > 0)?.date ?? todayKey;
  const elapsedDays = data.days.filter((d) => d.date >= firstTracked && d.date <= todayKey).length || 1;
  const mode: "day" | "month" = view === "year" || data.days.length > 92 ? "month" : "day";
  const buckets = useMemo(() => bucketize(data.days, mode, goalMs), [data, mode, goalMs]);
  const active = data.projects.filter((p) => (t.byProject[p.id] ?? 0) > 0 || !p.archived);
  const shown = active.filter((p) => (t.byProject[p.id] ?? 0) > 0);
  const best = [...data.days].sort((a, b) => b.totalMs - a.totalMs)[0];

  // Most productive weekday (for week+ views)
  const byWeekday = Array.from({ length: 7 }, () => ({ ms: 0, n: 0 }));
  data.days.filter((d) => d.date <= todayKey).forEach((d) => { const w = parseDay(d.date).getDay(); byWeekday[w].ms += d.totalMs; byWeekday[w].n++; });
  const topWeekday = byWeekday.map((v, i) => ({ i, avg: v.n ? v.ms / v.n : 0 })).sort((a, b) => b.avg - a.avg)[0];
  const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

  const kpis = view === "day"
    ? [
        { label: "Total", value: fmtDuration(t.totalMs) },
        { label: "Daily goal", value: `${pct(t.totalMs, goalMs)}%`, good: t.totalMs >= goalMs },
        { label: "Tasks done", value: String(t.tasksCompleted) },
        { label: "Focus sessions", value: String(t.sessions) },
        { label: "Longest session", value: fmtDuration(t.longestSessionMs) },
      ]
    : [
        { label: "Total", value: t.totalMs >= 100 * 3_600_000 ? fmtHours(t.totalMs) : fmtDuration(t.totalMs) },
        { label: "Avg / day", value: fmtDuration(t.totalMs / elapsedDays) },
        { label: "Goal hit", value: `${t.goalDays} / ${elapsedDays} days`, sub: `${pct(t.goalDays, elapsedDays)}%` },
        { label: "Tasks done", value: String(t.tasksCompleted) },
        { label: view === "week" ? "Best day" : "Most productive", value: view === "week" ? (best?.totalMs ? parseDay(best.date).toLocaleDateString([], { weekday: "long" }) : "–") : topWeekday.avg ? WEEKDAYS[topWeekday.i] : "–" },
      ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <div className="text-[11px] uppercase tracking-wider text-faint">{k.label}</div>
            <div className={cn("tabular mt-1 text-xl font-semibold tracking-tight", (k as any).good && "text-good")}>{k.value}</div>
            {(k as any).sub && <div className="tabular text-xs text-muted">{(k as any).sub}</div>}
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        {view !== "day" ? (
          <Card className="p-5">
            <SectionTitle action={
              <Button variant="ghost" size="sm" onClick={() => setAsTable(!asTable)}>{asTable ? <><BarChart3 size={13} /> Chart</> : <><Table2 size={13} /> Table</>}</Button>
            }>{mode === "month" ? "Hours per month" : "Hours per day"}</SectionTitle>
            <Legend projects={shown} />
            {asTable ? <BucketTable buckets={buckets} projects={shown} /> : <StackedBars key={`${data.from}:${data.to}`} buckets={buckets} projects={shown} goalMs={mode === "day" ? goalMs : 0} />}
          </Card>
        ) : (
          <DayBreakdown data={data} projects={shown} goalMs={goalMs} />
        )}
        <Distribution projects={active} totals={t.byProject} totalMs={t.totalMs} />
      </div>

      {view !== "day" && mode === "day" && <Consistency days={data.days} goalMs={goalMs} todayKey={todayKey} />}
    </div>
  );
}

function Legend({ projects }: { projects: Project[] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted">
      {projects.map((p) => <span key={p.id} className="flex items-center gap-1.5"><Dot color={p.color} /> {p.name}</span>)}
    </div>
  );
}

function StackedBars({ buckets, projects, goalMs }: { buckets: Bucket[]; projects: Project[]; goalMs: number }) {
  const rows = buckets.map((b) => ({ label: b.label, full: b.full, total: b.totalMs / 3_600_000, ...Object.fromEntries(projects.map((p) => [`p${p.id}`, (b.byProject[p.id] ?? 0) / 3_600_000])) }));
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 34, left: -18, bottom: 0 }} barCategoryGap={rows.length > 20 ? "18%" : "28%"}>
          <CartesianGrid vertical={false} stroke="rgb(var(--line))" strokeDasharray="0" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "rgb(var(--faint))", fontSize: 11 }} interval={rows.length > 16 ? "preserveStartEnd" : 0} minTickGap={6} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "rgb(var(--faint))", fontSize: 11 }} tickFormatter={(v) => `${v}h`} allowDecimals={false} />
          <Tooltip cursor={{ fill: "rgb(var(--raised))", opacity: 0.6 }} content={<ChartTip projects={projects} />} />
          {goalMs > 0 && <ReferenceLine y={goalMs / 3_600_000} stroke="rgb(var(--muted))" strokeDasharray="4 4" label={{ value: "Goal", position: "right", fill: "rgb(var(--muted))", fontSize: 11 }} />}
          {projects.map((p, i) => (
            <Bar key={p.id} dataKey={`p${p.id}`} stackId="a" fill={p.color} stroke="rgb(var(--panel))" strokeWidth={1} radius={i === projects.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive animationDuration={500} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ChartTip({ active, payload, projects }: any) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="min-w-[170px] rounded-xl border border-line bg-panel px-3 py-2.5 text-xs shadow-xl">
      <p className="mb-1.5 font-medium">{row.full}</p>
      {(projects as Project[]).filter((p) => row[`p${p.id}`] > 0).map((p) => (
        <div key={p.id} className="flex items-center gap-2 py-0.5">
          <Dot color={p.color} size={7} /><span className="flex-1 text-muted">{p.name}</span>
          <span className="tabular">{fmtDuration(row[`p${p.id}`] * 3_600_000)}</span>
        </div>
      ))}
      <div className="mt-1.5 flex justify-between border-t border-line pt-1.5 font-medium"><span>Total</span><span className="tabular">{fmtDuration(row.total * 3_600_000)}</span></div>
    </div>
  );
}

function BucketTable({ buckets, projects }: { buckets: Bucket[]; projects: Project[] }) {
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-panel text-left text-[11px] uppercase tracking-wider text-faint">
          <tr><th className="py-1.5 font-medium">Period</th>{projects.map((p) => <th key={p.id} className="px-2 text-right font-medium">{p.name}</th>)}<th className="text-right font-medium">Total</th></tr>
        </thead>
        <tbody className="tabular">
          {buckets.map((b) => (
            <tr key={b.key} className="border-t border-line">
              <td className="py-1.5 text-muted">{b.full}</td>
              {projects.map((p) => <td key={p.id} className="px-2 text-right">{b.byProject[p.id] ? fmtDuration(b.byProject[p.id]) : <span className="text-faint">–</span>}</td>)}
              <td className="text-right font-medium">{fmtDuration(b.totalMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayBreakdown({ data, projects, goalMs }: { data: AnalyticsData; projects: Project[]; goalMs: number }) {
  const d = data.days[0];
  const max = Math.max(goalMs / Math.max(1, data.projects.filter((p) => !p.archived).length), ...projects.map((p) => d.byProject[p.id] ?? 0));
  return (
    <Card className="p-5">
      <SectionTitle>Time per project</SectionTitle>
      {d.totalMs === 0 ? <p className="text-sm text-muted">No time tracked on this day.</p> : (
        <div className="space-y-3">
          {[...projects].sort((a, b) => (d.byProject[b.id] ?? 0) - (d.byProject[a.id] ?? 0)).map((p) => (
            <div key={p.id}>
              <div className="mb-1 flex justify-between text-sm"><span className="flex items-center gap-2"><Dot color={p.color} />{p.name}</span><span className="tabular">{fmtDuration(d.byProject[p.id] ?? 0)}</span></div>
              <div className="h-2 rounded-full bg-raised"><div className="h-full rounded-full" style={{ width: `${((d.byProject[p.id] ?? 0) / max) * 100}%`, background: p.color }} /></div>
            </div>
          ))}
          <p className="pt-2 text-sm text-muted">
            {d.totalMs >= goalMs ? "Daily goal reached." : `${fmtDuration(goalMs - d.totalMs)} short of the daily goal.`}{" "}
            {d.sessions} focus session{d.sessions === 1 ? "" : "s"}, longest {fmtDuration(d.longestSessionMs)}.
          </p>
        </div>
      )}
    </Card>
  );
}

function Distribution({ projects, totals, totalMs }: { projects: Project[]; totals: Record<number, number>; totalMs: number }) {
  const rows = [...projects].sort((a, b) => (totals[b.id] ?? 0) - (totals[a.id] ?? 0));
  return (
    <Card className="p-5">
      <SectionTitle>Where the time went</SectionTitle>
      {totalMs > 0 && (
        <div className="mb-4 flex h-3 gap-[2px] overflow-hidden rounded-full">
          {rows.filter((p) => totals[p.id]).map((p) => <div key={p.id} style={{ width: `${(totals[p.id] / totalMs) * 100}%`, background: p.color }} title={p.name} />)}
        </div>
      )}
      <ul className="space-y-2.5">
        {rows.map((p) => (
          <li key={p.id} className="flex items-center gap-2.5 text-sm">
            <Dot color={p.color} />
            <span className={cn("flex-1 truncate", !totals[p.id] && "text-muted")}>{p.name}</span>
            <span className="tabular text-muted">{pct(totals[p.id] ?? 0, totalMs)}%</span>
            <span className="tabular w-16 text-right font-medium">{fmtDuration(totals[p.id] ?? 0, { compact: true })}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Consistency({ days, goalMs, todayKey }: { days: AnalyticsDay[]; goalMs: number; todayKey: string }) {
  return (
    <Card className="p-5">
      <SectionTitle>Daily consistency</SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {days.map((d) => {
          const future = d.date > todayKey;
          const r = goalMs ? d.totalMs / goalMs : 0;
          return (
            <div key={d.date} title={`${parseDay(d.date).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}: ${fmtDuration(d.totalMs)}`}
              className={cn("h-6 w-6 rounded-md", future && "opacity-30")}
              style={{ background: r >= 1 ? "rgb(var(--good))" : r > 0 ? `rgb(var(--accent) / ${0.18 + r * 0.6})` : "rgb(var(--raised))" }} />
          );
        })}
      </div>
      <div className="mt-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-raised" /> None</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: "rgb(var(--accent) / .5)" }} /> Partial</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-good" /> Goal hit</span>
      </div>
    </Card>
  );
}
