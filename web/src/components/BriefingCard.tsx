import { AssistantName } from "./AssistantName";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Clock, Loader2, Play, RefreshCw, Sparkles } from "lucide-react";
import type { AiRun, Briefing, Project } from "@shared/types";
import { api, queryClient, useTimer } from "../lib/api";
import { fmtTime } from "../lib/format";
import { Button, Card, Dot, cn } from "./ui";

export const fmtCost = (usd: number) => (usd < 0.01 ? "<1¢" : usd < 1 ? `${Math.round(usd * 100)}¢` : `$${usd.toFixed(2)}`);

/** "Plan my day": an AI morning briefing with startable focus blocks. Only runs when the user asks. */
export function BriefingCard({ projects, runningProjectId }: { projects: Project[]; runningProjectId: number | null }) {
  const timer = useTimer();
  const q = useQuery({ queryKey: ["ai-briefing"], queryFn: () => api<AiRun<Briefing> | null>("/ai/briefing") });
  const make = useMutation({
    mutationFn: () => api<AiRun<Briefing>>("/ai/briefing", { method: "POST" }),
    onSuccess: (d) => { queryClient.setQueryData(["ai-briefing"], d); queryClient.invalidateQueries({ queryKey: ["integrations"] }); },
  });
  const byId = new Map(projects.map((p) => [p.id, p]));
  const b = q.data;

  return (
    <Card className="relative overflow-hidden p-5">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-accent/[0.07] to-transparent" />
      <div className="relative">
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wider text-faint"><Sparkles size={13} className="text-accent" /> Today's plan</p>
          {b && (
            <Button size="sm" variant="ghost" onClick={() => make.mutate()} disabled={make.isPending} title="Make a new plan from what's happened since">
              {make.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Re-plan
            </Button>
          )}
        </div>

        {make.isError && <p role="alert" className="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">{(make.error as Error).message}</p>}

        {!b ? (
          <div className="flex flex-wrap items-center gap-4">
            <p className="max-w-xl flex-1 text-sm text-muted">
              Let <AssistantName /> look at your projects, tasks{" "}and calendar, and suggest how to spend your focus time today, each block with a first step you can start right away.
            </p>
            <Button variant="primary" onClick={() => make.mutate()} disabled={make.isPending}>
              {make.isPending ? <><Loader2 size={14} className="animate-spin" /> Planning…</> : <><Sparkles size={14} /> Plan my day</>}
            </Button>
          </div>
        ) : (
          <div className={cn(make.isPending && "opacity-50")}>
            <p className="text-lg font-semibold tracking-tight">{b.content.greeting}</p>
            <p className="mt-1 text-sm text-muted">{b.content.summary}</p>
            <ol className="mt-4 space-y-2">
              {b.content.blocks.map((blk, idx) => {
                const p = byId.get(blk.projectId);
                const running = runningProjectId === blk.projectId;
                return (
                  <li key={idx} className="flex items-start gap-3 rounded-xl bg-raised/60 px-3 py-2.5">
                    <span className="tabular mt-0.5 w-5 shrink-0 text-xs text-faint">{idx + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 text-sm">
                        {p && <Dot color={p.color} />}
                        <span className="font-medium">{blk.project}</span>
                        <span className="tabular text-xs text-muted">{blk.minutes} min</span>
                        {blk.startAfter && <span className="inline-flex items-center gap-1 text-xs text-warn"><Clock size={11} /> after {blk.startAfter}</span>}
                      </p>
                      <p className="mt-0.5 text-sm">{blk.firstStep}</p>
                      <p className="text-xs text-faint">{blk.why}</p>
                    </div>
                    {running ? (
                      <span className="shrink-0 pt-1 text-xs font-medium text-good">Tracking</span>
                    ) : (
                      <Button size="sm" variant="subtle" className="shrink-0" onClick={() => timer.start(blk.projectId)} aria-label={`Start ${blk.project}`}><Play size={12} /> Start</Button>
                    )}
                  </li>
                );
              })}
            </ol>
            {b.content.headsUp.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm text-muted">
                {b.content.headsUp.map((h, idx) => <li key={idx} className="flex gap-2"><span className="text-warn">•</span>{h}</li>)}
              </ul>
            )}
            <p className="mt-3 text-[11px] text-faint">
              Planned {fmtTime(b.createdAt)} by <AssistantName emoji /> (Claude) · {fmtCost(b.costUsd)} · it can be wrong, so use what helps.{" "}
              <Link to="/integrations" className="hover:text-fg hover:underline">What's sent</Link>
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
