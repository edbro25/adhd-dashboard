import { useMutation } from "@tanstack/react-query";
import { Moon, Play } from "lucide-react";
import type { DashboardData } from "@shared/types";
import { api, queryClient } from "../lib/api";
import { fmtTime } from "../lib/format";
import { Button, cn } from "./ui";

/**
 * "Paused while your Mac slept" nudge. The server pauses a running timer when the Mac sleeps, shuts down or quits;
 * nothing needs answering, this just offers a one-tap Resume. Any timer action (or Dismiss) clears it.
 */
export function SleepPausePrompt({ data, compact = false, onChanged }: { data: DashboardData; compact?: boolean; onChanged?: () => void }) {
  const act = useMutation({
    mutationFn: (path: "/timer/resume" | "/timer/sleep-pause/dismiss") => api<DashboardData>(path, { method: "POST" }),
    onSuccess: (d) => {
      queryClient.setQueryData(["dashboard"], d);
      onChanged?.();
    },
  });
  const p = data.sleepPause;
  if (!p) return null;
  const color = data.projects.find((r) => r.project.id === p.projectId)?.project.color;

  return (
    <div role="status" className={cn("flex animate-fade-up gap-3 rounded-xl border border-line bg-raised/60", compact ? "mx-3 mb-2 flex-col p-3" : "items-center p-4")}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Moon size={compact ? 16 : 18} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 text-sm">
          <p className="font-medium">
            <span style={{ color }}>{p.projectName}</span> paused at {fmtTime(p.pausedAt)}
          </p>
          <p className="text-muted">Your Mac went to sleep, so the clock stopped. Time while it slept wasn't counted.</p>
        </div>
      </div>
      <div className={cn("flex shrink-0 gap-2", compact && "pl-7")}>
        <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate("/timer/sleep-pause/dismiss")}>Dismiss</Button>
        <Button size="sm" variant="primary" disabled={act.isPending} onClick={() => act.mutate("/timer/resume")}><Play size={13} /> Resume</Button>
      </div>
    </div>
  );
}
