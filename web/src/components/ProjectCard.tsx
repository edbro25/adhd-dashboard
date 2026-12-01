import { Pause, Play, Square, Sparkles, Pencil, GitCommitHorizontal, GitPullRequest, CircleDot, Mail } from "lucide-react";
import type { ProjectToday, TimerState } from "@shared/types";
import { Button, Card, Progress, cn } from "./ui";
import { fmtDuration, fmtHours, fmtRelative, pct } from "../lib/format";
import { useTimer } from "../lib/api";

export function ProjectCard({
  row, shareMinutes, timer, sessionMs, isFocus, onEdit, onCheckIn, now, index = 0,
}: {
  row: ProjectToday; shareMinutes: number; timer: TimerState; sessionMs: number; isFocus: boolean; onEdit: () => void; onCheckIn?: () => void; now: number; index?: number;
}) {
  const t = useTimer();
  const { project: p } = row;
  const mine = timer.projectId === p.id;
  const running = mine && timer.status === "running";
  const paused = mine && timer.status === "paused";
  const progress = pct(row.todayMs, shareMinutes * 60_000);
  const met = progress >= 100;

  return (
    <Card
      className={cn("group relative flex flex-col overflow-hidden p-4 transition-all duration-300 animate-fade-up hover:border-faint/40", running && "shadow-lg")}
      style={{ animationDelay: `${index * 40}ms`, ...(running ? { borderColor: p.color, boxShadow: `0 0 0 1px ${p.color}55, 0 10px 40px -12px ${p.color}66` } : {}) }}
    >
      <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: p.color, opacity: running ? 1 : 0.7 }} />
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate font-semibold tracking-tight">{p.name}</h3>
            {isFocus && !running && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                <Sparkles size={10} /> Focus
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted" title={row.currentTask?.title}>
            {row.currentTask ? row.currentTask.title : <span className="text-faint">No current task</span>}
          </p>
        </div>
        <div className="-mr-1.5 -mt-1 flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {onCheckIn && (
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onCheckIn} aria-label={`AI check-in for ${p.name}`} title="AI check-in: where it stands, what's next">
              <Sparkles size={13} />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onEdit} aria-label={`Edit ${p.name}`}>
            <Pencil size={13} />
          </Button>
        </div>
      </div>

      <div className="mb-2 flex items-baseline justify-between">
        <span className="tabular text-2xl font-semibold tracking-tight">{fmtDuration(row.todayMs)}</span>
        <span className={cn("tabular text-xs", met ? "text-good" : "text-muted")}>
          {progress}% of {shareMinutes}m
        </span>
      </div>
      <Progress value={progress} color={p.color} />

      {row.emailsWaiting > 0 && (
        <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-raised/60 px-2.5 py-1.5 text-[11px] text-muted"
          title="Emails linked to this project where someone is waiting on your reply. See the Inbox card.">
          <Mail size={12} /> <span className="tabular">{row.emailsWaiting}</span> email{row.emailsWaiting === 1 ? "" : "s"} waiting on you
        </p>
      )}
      {row.dev && (
        <a href={row.dev.latest?.url ?? undefined} target="_blank" rel="noreferrer"
          title={[
            `${row.dev.commitsWeek} commit${row.dev.commitsWeek === 1 ? "" : "s"} this week`,
            row.dev.openPrs ? `${row.dev.openPrs} open pull request${row.dev.openPrs === 1 ? "" : "s"}` : "",
            row.dev.openIssues ? `${row.dev.openIssues} open issue${row.dev.openIssues === 1 ? "" : "s"}` : "",
            row.dev.latest ? `Latest: ${row.dev.latest.title} (${row.dev.latest.repo}, ${fmtRelative(row.dev.latest.at, now)})` : "No recent activity",
          ].filter(Boolean).join("\n")}
          className="mt-3 flex items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-lg bg-raised/60 px-2.5 py-1.5 text-[11px] text-muted transition-colors hover:text-fg">
          <span className="inline-flex items-center gap-1"><GitCommitHorizontal size={12} /><span className="tabular">{row.dev.commitsWeek}</span> this week</span>
          {row.dev.openPrs > 0 && <span className="inline-flex items-center gap-1"><GitPullRequest size={11} /><span className="tabular">{row.dev.openPrs}</span></span>}
          {row.dev.openIssues > 0 && <span className="inline-flex items-center gap-1"><CircleDot size={11} /><span className="tabular">{row.dev.openIssues}</span></span>}
        </a>
      )}

      <dl className="mt-4 grid grid-cols-3 gap-2 text-[11px]">
        <Stat label="Week" value={fmtDuration(row.weekMs, { compact: true })} />
        <Stat label="Month" value={fmtDuration(row.monthMs, { compact: true })} />
        <Stat label="Lifetime" value={fmtHours(row.lifetimeMs)} />
      </dl>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
        <span className="truncate text-[11px] text-faint">
          {running ? <span style={{ color: p.color }} className="font-medium">● Tracking · {fmtDuration(sessionMs)}</span> : paused ? "Paused" : `Last: ${fmtRelative(row.lastActivityAt, now)}`}
        </span>
        <div className="flex shrink-0 gap-1">
          {running ? (
            <Button size="sm" variant="subtle" onClick={t.pause} aria-label={`Pause ${p.name}`}><Pause size={13} /> Pause</Button>
          ) : (
            <Button size="sm" variant="subtle" onClick={() => (paused ? t.resume() : t.start(p.id, row.currentTask?.id))}
              className="hover:bg-[var(--c)] hover:text-white" style={{ ["--c" as string]: p.color }}
              aria-label={`${paused ? "Resume" : "Start"} ${p.name}`}>
              <Play size={13} /> {paused ? "Resume" : "Start"}
            </Button>
          )}
          {mine && (
            <Button size="sm" variant="ghost" onClick={t.stop} aria-label={`Stop ${p.name}`}><Square size={12} /></Button>
          )}
        </div>
      </div>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-faint">{label}</dt>
      <dd className="tabular mt-0.5 font-medium text-fg">{value}</dd>
    </div>
  );
}
