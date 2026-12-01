import { AssistantName } from "./AssistantName";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Play, RefreshCw, Sparkles } from "lucide-react";
import type { AiRun, Project, ProjectCheckIn } from "@shared/types";
import { api, queryClient, useTimer } from "../lib/api";
import { fmtTime } from "../lib/format";
import { Button, Modal } from "./ui";
import { fmtCost } from "./BriefingCard";

/** AI check-in for one project: where it stands and the single next action. */
export function CheckInDialog({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const timer = useTimer();
  const key = ["ai-checkin", project?.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<AiRun<ProjectCheckIn> | null>(`/ai/projects/${project!.id}`), enabled: !!project });
  const make = useMutation({
    mutationFn: () => api<AiRun<ProjectCheckIn>>(`/ai/projects/${project!.id}`, { method: "POST" }),
    onSuccess: (d) => { queryClient.setQueryData(key, d); queryClient.invalidateQueries({ queryKey: ["integrations"] }); },
  });
  const c = q.data;

  return (
    <Modal open={!!project} onClose={onClose} title={project ? `Check in: ${project.name}` : ""}
      footer={c ? (
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => make.mutate()} disabled={make.isPending}>
            {make.isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Ask again
          </Button>
          <Button variant="primary" onClick={() => { timer.start(project!.id); onClose(); }}><Play size={14} /> Start {c.content.suggestedMinutes} min</Button>
        </>
      ) : undefined}>
      {make.isError && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">{(make.error as Error).message}</p>}
      {q.isLoading ? <p className="text-sm text-muted">Loading…</p> : !c ? (
        <div className="space-y-3 text-sm">
          <p className="text-muted"><AssistantName /> reads this project's tracked time, tasks and linked activity, and tells you where it stands and what to do next.</p>
          <Button variant="primary" onClick={() => make.mutate()} disabled={make.isPending}>
            {make.isPending ? <><Loader2 size={14} className="animate-spin" /> Thinking…</> : <><Sparkles size={14} /> Check in</>}
          </Button>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <p>{c.content.status}</p>
          <div className="rounded-xl bg-accent/10 px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Next action</p>
            <p className="mt-0.5 font-medium">{c.content.nextAction}</p>
          </div>
          {c.content.blockers.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">In the way</p>
              <ul className="mt-1 space-y-1">{c.content.blockers.map((x, idx) => <li key={idx} className="flex gap-2 text-muted"><span className="text-warn">•</span>{x}</li>)}</ul>
            </div>
          )}
          <p className="text-[11px] text-faint">By <AssistantName emoji /> (Claude) at {fmtTime(c.createdAt)} · {fmtCost(c.costUsd)} · it can be wrong, so use what helps.</p>
        </div>
      )}
    </Modal>
  );
}
