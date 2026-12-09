import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Bot, CalendarDays, Check, CheckCircle2, CircleDot, Flame, GitCommitHorizontal, GitPullRequest, PartyPopper, Play, Plus, Sparkles, Target } from "lucide-react";
import type { Project } from "@shared/types";
import { api, useApiMutation, useDashboard, useIntegrations, useTimer, useProfile } from "../lib/api";
import { assistantLine, greeting } from "@shared/persona";
import { AssistantAvatar } from "../components/AssistantAvatar";
import { useLiveDashboard, type LiveDashboard } from "../lib/live";
import { fmtDuration, fmtRelative, fmtTime, pct } from "../lib/format";
import { Button, Card, Dot, Empty, Input, Ring, SectionTitle, cn } from "../components/ui";
import { ProjectCard } from "../components/ProjectCard";
import { ProjectDialog } from "../components/ProjectDialog";
import { AwayPrompt } from "../components/AwayPrompt";
import { SleepPausePrompt } from "../components/SleepPausePrompt";
import { InboxCard } from "../components/InboxCard";
import { BriefingCard } from "../components/BriefingCard";
import { CheckInDialog } from "../components/CheckInDialog";

export function shareFor(p: Project, goal: number, active: number) {
  return p.dailyGoalMinutes > 0 ? p.dailyGoalMinutes : active ? Math.round(goal / active) : 0;
}

export default function Dashboard() {
  const q = useDashboard();
  const live = useLiveDashboard(q.data);
  const [editing, setEditing] = useState<Project | null | "new">(null);
  const [checkIn, setCheckIn] = useState<Project | null>(null);
  const { data: integrations = [] } = useIntegrations();
  const aiOn = integrations.some((i) => i.id === "claude" && i.status === "connected");

  if (q.isError) return <Empty title="Can't reach the local server">Start it with <code className="text-fg">npm run dev</code> and refresh.</Empty>;
  if (!live) return <Skeleton />;

  const goalMs = live.goalMinutes * 60_000;
  const evenShare = live.projects.length ? Math.round(live.goalMinutes / live.projects.length) : 0;

  return (
    <div className="space-y-8">
      <Header live={live} />
      <SleepPausePrompt data={live} />
      <AwayPrompt data={live} />
      {live.agentPending > 0 && (
        <Link to="/delegate" className="flex items-center gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm hover:bg-warn/15">
          <Bot size={16} className="text-warn" />
          <span className="flex-1"><b>{live.agentPending}</b> delegated action{live.agentPending === 1 ? " is" : "s are"} waiting for your approval.</span>
          <span className="text-xs text-muted">Review →</span>
        </Link>
      )}
      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr_1fr]">
        <GoalCard live={live} goalMs={goalMs} />
        <FocusCard live={live} />
        <ScoreCard live={live} />
      </div>

      {aiOn && <BriefingCard projects={live.projects.map((r) => r.project)} runningProjectId={live.timer.status === "running" ? live.timer.projectId : null} />}

      <section>
        <SectionTitle action={<Button size="sm" variant="ghost" onClick={() => setEditing("new")}><Plus size={14} /> Project</Button>}>Projects</SectionTitle>
        {live.projects.length === 0 ? (
          <Empty title="No projects yet" icon={<Target size={28} />}>
            <Button className="mt-3" variant="primary" onClick={() => setEditing("new")}><Plus size={14} /> Create your first project</Button>
          </Empty>
        ) : (
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(228px,1fr))]">
            {live.projects.map((row, i) => (
              <ProjectCard
                key={row.project.id} index={i} row={row} timer={live.timer} sessionMs={live.sessionMs} now={live.liveNow}
                shareMinutes={shareFor(row.project, live.goalMinutes, live.projects.length)}
                isFocus={live.focus?.projectId === row.project.id}
                onEdit={() => setEditing(row.project)}
                onCheckIn={aiOn ? () => setCheckIn(row.project) : undefined}
              />
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Timeline live={live} />
        <Insights live={live} />
        <RecentTasks live={live} />
        <Upcoming live={live} />
        {live.email.connected && <InboxCard data={live} projects={live.projects.map((r) => r.project)} now={live.liveNow} />}
        {live.devActivity.length > 0 && <DevFeed live={live} />}
      </div>

      <CheckInDialog project={checkIn} onClose={() => setCheckIn(null)} />
      <ProjectDialog open={editing !== null} project={editing === "new" ? null : editing} onClose={() => setEditing(null)} evenShare={evenShare} />
    </div>
  );
}

function Header({ live }: { live: LiveDashboard }) {
  const d = new Date(live.liveNow);
  const profile = useProfile();
  const line = assistantLine(
    profile,
    { hour: d.getHours(), todayMin: live.todayMs / 60_000, goalMin: live.goalMinutes, running: live.timer.status === "running", streakDays: live.streakDays },
    d.toDateString(),
  );
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <AssistantAvatar className="h-14 w-14 text-3xl shadow-lg shadow-black/25 sm:h-[72px] sm:w-[72px] sm:text-4xl" />
        <div className="min-w-0">
          <p className="text-sm text-muted">{d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight sm:text-3xl">{greeting(d.getHours(), profile.name)}</h1>
          <p className="mt-1 text-sm text-muted">
            <span className="font-medium text-fg">{profile.assistantName}:</span> {line}
          </p>
        </div>
      </div>
      <div className="flex gap-6 text-right">
        <Kpi label="Tracked today" value={fmtDuration(live.todayMs)} />
        <Kpi label="Remaining" value={live.todayMs >= live.goalMinutes * 60_000 ? "Done" : fmtDuration(live.goalMinutes * 60_000 - live.todayMs)} />
        <Kpi label="Score" value={String(live.score)} />
      </div>
    </header>
  );
}
function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-faint">{label}</div>
      <div className="tabular mt-0.5 text-lg font-semibold">{value}</div>
    </div>
  );
}

function GoalCard({ live, goalMs }: { live: LiveDashboard; goalMs: number }) {
  const p = pct(live.todayMs, goalMs);
  const done = p >= 100;
  const remaining = Math.max(0, goalMs - live.todayMs);
  return (
    <Card className={cn("relative flex items-center gap-5 overflow-hidden p-5", done && "border-good/40")}>
      {done && <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-good/10 to-transparent" />}
      <Ring value={p} size={116} color={done ? "rgb(var(--good))" : undefined}>
        <span className="tabular text-2xl font-semibold">{p}%</span>
        <span className="text-[11px] text-muted">of daily goal</span>
      </Ring>
      <div className="relative min-w-0">
        <p className="text-[13px] font-semibold uppercase tracking-wider text-faint">Daily goal</p>
        <p className="tabular mt-1 whitespace-nowrap text-2xl font-semibold tracking-tight">
          {Math.floor(live.todayMs / 60_000)} <span className="block text-xs font-normal text-muted">of {live.goalMinutes} minutes</span>
        </p>
        {done ? (
          <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-good"><PartyPopper size={15} /> Goal reached. Nice work.</p>
        ) : (
          <p className="mt-2 text-sm text-muted"><span className="tabular font-medium text-fg">{fmtDuration(remaining)}</span> to go</p>
        )}
        {/* Stacked share of today by project: shows *where* the time went at a glance */}
        <div className="mt-3 flex h-1.5 w-full max-w-[220px] gap-[2px] overflow-hidden rounded-full bg-raised">
          {live.projects.filter((r) => r.todayMs > 0).map((r) => (
            <div key={r.project.id} title={`${r.project.name}: ${fmtDuration(r.todayMs)}`} style={{ width: `${(r.todayMs / Math.max(goalMs, live.todayMs)) * 100}%`, background: r.project.color }} className="h-full transition-all duration-700" />
          ))}
        </div>
      </div>
    </Card>
  );
}

function FocusCard({ live }: { live: LiveDashboard }) {
  const t = useTimer();
  const f = live.focus;
  const row = f && live.projects.find((r) => r.project.id === f.projectId);
  const runningThis = row && live.timer.status === "running" && live.timer.projectId === row.project.id;
  return (
    <Card className="flex flex-col p-5">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wider text-faint"><Sparkles size={13} className="text-accent" /> Today's focus</p>
      {f && row ? (
        <>
          <p className="mt-3 text-lg font-semibold leading-snug tracking-tight">
            Spend the next <span className="tabular">{f.minutes} min</span> on{" "}
            <span style={{ color: row.project.color }}>{row.project.name}</span>.
          </p>
          <p className="mt-1 text-sm text-muted">{f.reason}</p>
          <div className="mt-auto pt-4">
            {runningThis ? (
              <p className="flex items-center gap-1.5 text-sm font-medium text-good"><Check size={15} /> You're on it.</p>
            ) : (
              <Button variant="primary" onClick={() => t.start(row.project.id, row.currentTask?.id)}><Play size={14} /> Start {row.project.name}</Button>
            )}
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">{live.projects.length ? "You've hit today's goal. Rest, or keep the momentum on whatever excites you." : "Add a project to get suggestions."}</p>
      )}
    </Card>
  );
}

function ScoreCard({ live }: { live: LiveDashboard }) {
  const touched = live.projects.filter((r) => r.todayMs >= 60_000).length;
  return (
    <Card className="flex flex-col p-5">
      <p className="text-[13px] font-semibold uppercase tracking-wider text-faint">Productivity score</p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="tabular text-4xl font-semibold tracking-tight">{live.score}</span>
        <span className="text-sm text-muted">/ 100</span>
      </div>
      <div className="mt-3 space-y-1.5 text-xs text-muted">
        <div className="flex justify-between"><span>Goal progress <span className="text-faint">(75%)</span></span><span className="tabular text-fg">{live.scoreBreakdown.goal}%</span></div>
        <div className="flex justify-between"><span>Projects touched <span className="text-faint">(25%)</span></span><span className="tabular text-fg">{touched} of {live.projects.length}</span></div>
      </div>
      {live.streakDays > 0 && (
        <p className="mt-auto flex items-center gap-1.5 pt-3 text-sm"><Flame size={15} className="text-warn" /> <span className="tabular font-medium">{live.streakDays}-day</span> <span className="text-muted">goal streak</span></p>
      )}
    </Card>
  );
}

function Timeline({ live }: { live: LiveDashboard }) {
  const start = new Date(live.liveNow); start.setHours(6, 0, 0, 0);
  const firstEntry = live.timeline[0]?.startedAt;
  const s = Math.min(start.getTime(), firstEntry ?? Infinity);
  const end = Math.max(live.liveNow, new Date(live.liveNow).setHours(22, 0, 0, 0));
  const span = end - s;
  const hours: number[] = [];
  for (let h = new Date(s).getHours() + 1; h <= new Date(end).getHours(); h += 3) hours.push(h);
  return (
    <Card className="p-5">
      <SectionTitle>Today's activity</SectionTitle>
      <div className="relative h-10 rounded-lg bg-raised">
        {live.timeline.map((e) => {
          const eEnd = e.endedAt ?? live.liveNow;
          return (
            <div key={e.id} className="group absolute top-1.5 bottom-1.5 rounded-[4px]" title={`${e.projectName} · ${fmtTime(e.startedAt)}–${e.endedAt ? fmtTime(e.endedAt) : "now"} · ${fmtDuration(eEnd - e.startedAt)}`}
              style={{ left: `${((e.startedAt - s) / span) * 100}%`, width: `max(3px, calc(${((eEnd - e.startedAt) / span) * 100}% - 2px))`, background: e.color }} />
          );
        })}
        <div className="absolute top-0 bottom-0 w-px bg-fg/60" style={{ left: `${((live.liveNow - s) / span) * 100}%` }} title="Now" />
      </div>
      <div className="relative mt-1.5 h-4 text-[10px] text-faint">
        {hours.map((h) => {
          const t = new Date(live.liveNow).setHours(h, 0, 0, 0);
          return <span key={h} className="tabular absolute -translate-x-1/2" style={{ left: `${((t - s) / span) * 100}%` }}>{h % 12 || 12}{h < 12 ? "a" : "p"}</span>;
        })}
      </div>
      {live.timeline.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Nothing tracked yet today. Hit Start on any project.</p>
      ) : (
        <ul className="mt-4 max-h-48 space-y-1 overflow-y-auto pr-1">
          {[...live.timeline].reverse().map((e) => (
            <li key={e.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-raised/60">
              <Dot color={e.color} />
              <span className="flex-1 truncate">{e.projectName}</span>
              <span className="tabular text-xs text-muted">{fmtTime(e.startedAt)} – {e.endedAt ? fmtTime(e.endedAt) : <span className="text-good">now</span>}</span>
              <span className="tabular w-14 text-right text-xs font-medium">{fmtDuration((e.endedAt ?? live.liveNow) - e.startedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Insights({ live }: { live: LiveDashboard }) {
  return (
    <Card className="p-5">
      <SectionTitle>Nudges</SectionTitle>
      {live.insights.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted"><Bell size={14} /> All quiet. Nothing needs your attention.</p>
      ) : (
        <ul className="space-y-2">
          {live.insights.map((i) => {
            const proj = i.projectId ? live.projects.find((r) => r.project.id === i.projectId)?.project : undefined;
            return (
              <li key={i.id} className={cn("flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-sm", i.level === "celebrate" ? "bg-good/10" : "bg-raised/70")}>
                <span className="mt-1.5">{proj ? <Dot color={proj.color} /> : i.level === "celebrate" ? <PartyPopper size={14} className="-mt-1 text-good" /> : <Bell size={13} className="-mt-0.5 text-muted" />}</span>
                <span className="leading-snug">{i.message}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function RecentTasks({ live }: { live: LiveDashboard }) {
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<number | "">("");
  const add = useApiMutation((body: { title: string; projectId: number }) => api("/tasks", { method: "POST", json: body }));
  const pid = projectId || live.focus?.projectId || live.projects[0]?.project.id;
  return (
    <Card className="p-5">
      <SectionTitle action={<Link to="/tasks" className="text-xs text-muted hover:text-fg">All tasks →</Link>}>Recently completed</SectionTitle>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && pid) add.mutate({ title, projectId: pid }, { onSuccess: () => setTitle("") });
        }}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Quick add a task…" aria-label="New task title" />
        <select value={pid ?? ""} onChange={(e) => setProjectId(Number(e.target.value))} aria-label="Project"
          className="h-9 max-w-[140px] rounded-lg border border-line bg-bg px-2 text-sm text-fg">
          {live.projects.map((r) => <option key={r.project.id} value={r.project.id}>{r.project.name}</option>)}
        </select>
        <Button type="submit" variant="subtle" size="icon" className="h-9 w-9 shrink-0" aria-label="Add task" disabled={!title.trim()}><Plus size={15} /></Button>
      </form>
      {live.recentlyCompleted.length === 0 ? (
        <p className="text-sm text-muted">No completed tasks yet.</p>
      ) : (
        <ul className="space-y-1">
          {live.recentlyCompleted.map((t) => (
            <li key={t.id} className="flex items-center gap-2.5 px-1 py-1 text-sm">
              <CheckCircle2 size={15} style={{ color: t.color }} className="shrink-0" />
              <span className="flex-1 truncate text-muted line-through decoration-faint">{t.title}</span>
              <span className="shrink-0 text-xs text-faint">{fmtRelative(t.completedAt, live.liveNow)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Upcoming({ live }: { live: LiveDashboard }) {
  const { data: integrations = [] } = useIntegrations();
  const t = useTimer();
  const cal = integrations.find((i) => i.category === "calendar" && i.available);
  const connected = cal && (cal.status === "connected" || cal.status === "error");
  const byId = new Map(live.projects.map((r) => [r.project.id, r.project]));
  const today = new Date(live.liveNow).toDateString();
  const dayLabel = (t0: number) => (new Date(t0).toDateString() === today ? "Today" : "Tomorrow");

  return (
    <Card className="p-5">
      <SectionTitle action={connected ? <Link to="/calendar" className="text-xs text-muted hover:text-fg">Calendar →</Link> : undefined}>Upcoming</SectionTitle>
      {!connected ? (
        <div className="flex items-start gap-3 rounded-xl bg-raised/60 p-3.5 text-sm">
          <CalendarDays size={16} className="mt-0.5 shrink-0 text-muted" />
          <div>
            <p className="font-medium">Connect your calendar</p>
            <p className="mt-0.5 text-muted">See meetings here, link them to projects, and compare planned time with tracked time.</p>
            <Link to="/integrations" className="mt-2 inline-block text-xs font-medium text-accent hover:underline">Connect Google Calendar →</Link>
          </div>
        </div>
      ) : live.upcoming.length === 0 ? (
        <p className="text-sm text-muted">Nothing on the calendar for the rest of today or tomorrow. Clear runway.</p>
      ) : (
        <ul className="space-y-1">
          {live.upcoming.map((e) => {
            const p = e.projectId ? byId.get(e.projectId) : undefined;
            const now = e.startAt <= live.liveNow && e.endAt > live.liveNow;
            const running = p && live.timer.status === "running" && live.timer.projectId === p.id;
            return (
              <li key={e.id} className="group flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-raised/60">
                <span className="tabular w-[64px] shrink-0 whitespace-nowrap text-xs text-muted">
                  {now ? <span className="font-medium text-good">Now</span> : e.allDay || dayLabel(e.startAt) !== "Today" ? (
                    <span className="flex flex-col leading-tight">{dayLabel(e.startAt)}{!e.allDay && <span className="text-faint">{fmtTime(e.startAt)}</span>}</span>
                  ) : fmtTime(e.startAt)}
                </span>
                {p ? <Dot color={p.color} /> : <span className="h-2 w-2 shrink-0 rounded-full border border-faint" />}
                <span className="min-w-0 flex-1 truncate" title={e.title}>{e.title}</span>
                {p && !running && !e.allDay && (
                  <Button size="sm" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={() => t.start(p.id)} aria-label={`Track ${p.name}`}><Play size={12} /> {p.name}</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function DevFeed({ live }: { live: LiveDashboard }) {
  const byId = new Map(live.projects.map((r) => [r.project.id, r.project]));
  const icon = { commit: GitCommitHorizontal, pr: GitPullRequest, issue: CircleDot };
  return (
    <Card className="p-5 lg:col-span-2">
      <SectionTitle action={<Link to="/integrations" className="text-xs text-muted hover:text-fg">Repositories →</Link>}>Development activity</SectionTitle>
      <ul className="grid gap-x-6 gap-y-1 md:grid-cols-2">
        {live.devActivity.map((a) => {
          const Icon = icon[a.kind];
          const p = a.projectId ? byId.get(a.projectId) : undefined;
          return (
            <li key={a.id}>
              <a href={a.url ?? undefined} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-raised/60">
                <Icon size={14} className={cn("shrink-0", a.state === "merged" ? "text-[#9085e9]" : a.state === "open" ? "text-good" : "text-muted")} />
                {p && <Dot color={p.color} />}
                <span className="min-w-0 flex-1 truncate">{a.number ? <span className="text-faint">#{a.number} </span> : null}{a.title}</span>
                <span className="hidden shrink-0 text-xs text-faint sm:inline">{a.isMine ? "you" : a.author}</span>
                <span className="w-16 shrink-0 text-right text-xs text-faint">{fmtRelative(a.at, live.liveNow)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="h-14 w-72 rounded-xl bg-raised" />
      <div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-2xl bg-raised" />)}</div>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(228px,1fr))]">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-56 rounded-2xl bg-raised" />)}</div>
    </div>
  );
}
