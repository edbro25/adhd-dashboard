import { useMutation } from "@tanstack/react-query";
import { Coffee } from "lucide-react";
import type { DashboardData } from "@shared/types";
import { api, queryClient } from "../lib/api";
import { fmtDuration, fmtTime } from "../lib/format";
import { Button, cn } from "./ui";

/**
 * "You were away" prompt. The menu bar app reports inactivity; if tracked time overlapped it,
 * the user decides whether that time counts. Shown on the dashboard and in the menu bar panel.
 */
export function AwayPrompt({ data, compact = false, onResolved }: { data: DashboardData; compact?: boolean; onResolved?: () => void }) {
  const resolve = useMutation({
    mutationFn: (action: "keep" | "discard") => api<DashboardData>("/timer/away/resolve", { method: "POST", json: { action } }),
    onSuccess: (d) => {
      queryClient.setQueryData(["dashboard"], d);
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      onResolved?.();
    },
  });
  const a = data.away;
  if (!a) return null;
  const project = data.projects.find((r) => r.project.id === a.projectId)?.project;

  return (
    <div role="alert" className={cn("flex animate-fade-up gap-3 rounded-xl border border-warn/40 bg-warn/10", compact ? "mx-3 mb-2 flex-col p-3" : "items-center p-4")}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Coffee size={compact ? 16 : 18} className="mt-0.5 shrink-0 text-warn" />
        <div className="min-w-0 text-sm">
          <p className="font-medium">You were away {fmtDuration(a.to - a.from)}</p>
          <p className="text-muted">
            {fmtTime(a.from)}–{fmtTime(a.to)}
            {project && <> while tracking <span style={{ color: project.color }}>{project.name}</span></>}. Count that time?
          </p>
        </div>
      </div>
      <div className={cn("flex shrink-0 gap-2", compact && "pl-7")}>
        <Button size="sm" variant="subtle" disabled={resolve.isPending} onClick={() => resolve.mutate("keep")}>Keep {fmtDuration(a.trackedMs)}</Button>
        <Button size="sm" variant="primary" disabled={resolve.isPending} onClick={() => resolve.mutate("discard")}>Discard it</Button>
      </div>
    </div>
  );
}
