import { useState } from "react";
import { ArrowDown, ArrowUp, ArchiveRestore, Pencil, Plus } from "lucide-react";
import type { Project } from "@shared/types";
import { api, useApiMutation, useDashboard, useProjects } from "../lib/api";
import { fmtDuration, fmtHours, fmtRelative } from "../lib/format";
import { Button, Card, Dot, Empty, SectionTitle } from "../components/ui";
import { ProjectDialog } from "../components/ProjectDialog";
import { shareFor } from "./Dashboard";

export default function Projects() {
  const { data: all = [] } = useProjects(true);
  const { data: dash } = useDashboard();
  const [editing, setEditing] = useState<Project | null | "new">(null);
  const active = all.filter((p) => !p.archived);
  const archived = all.filter((p) => p.archived);
  const goal = dash?.goalMinutes ?? 180;
  const stats = new Map(dash?.projects.map((r) => [r.project.id, r]));

  const reorder = useApiMutation((ids: number[]) => api("/projects/reorder", { method: "POST", json: { ids } }));
  const restore = useApiMutation((id: number) => api(`/projects/${id}`, { method: "PATCH", json: { archived: false } }));
  const move = (i: number, d: -1 | 1) => {
    const ids = active.map((p) => p.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    reorder.mutate(ids);
  };
  const totalShares = active.reduce((s, p) => s + shareFor(p, goal, active.length), 0);

  return (
    <div className="space-y-8">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-sm text-muted">
            {active.length} active · daily targets add up to <span className="tabular text-fg">{totalShares} min</span> against your {goal}-min goal
          </p>
        </div>
        <Button variant="primary" onClick={() => setEditing("new")}><Plus size={15} /> New project</Button>
      </header>

      {active.length === 0 ? (
        <Empty title="No active projects">Create one to start tracking.</Empty>
      ) : (
        <Card className="divide-y divide-line">
          {active.map((p, i) => {
            const s = stats.get(p.id);
            return (
              <div key={p.id} className="flex items-center gap-4 px-4 py-3">
                <div className="flex flex-col">
                  <button className="text-faint hover:text-fg disabled:opacity-20" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp size={13} /></button>
                  <button className="text-faint hover:text-fg disabled:opacity-20" disabled={i === active.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown size={13} /></button>
                </div>
                <Dot color={p.color} size={12} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.name}</p>
                  <p className="truncate text-xs text-muted">{s?.currentTask?.title ?? "No current task"} · {s?.openTaskCount ?? 0} open</p>
                </div>
                <Col label="Target" value={`${shareFor(p, goal, active.length)}m${p.dailyGoalMinutes ? "" : " (even)"}`} />
                <Col label="Today" value={fmtDuration(s?.todayMs ?? 0)} />
                <Col label="Week" value={fmtDuration(s?.weekMs ?? 0, { compact: true })} className="hidden sm:block" />
                <Col label="Lifetime" value={fmtHours(s?.lifetimeMs ?? 0)} className="hidden md:block" />
                <Col label="Last active" value={fmtRelative(s?.lastActivityAt ?? null)} className="hidden lg:block" />
                <Button variant="ghost" size="icon" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}><Pencil size={14} /></Button>
              </div>
            );
          })}
        </Card>
      )}

      {archived.length > 0 && (
        <section>
          <SectionTitle>Archived</SectionTitle>
          <Card className="divide-y divide-line">
            {archived.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm text-muted">
                <Dot color={p.color} />
                <span className="flex-1">{p.name}</span>
                <Button size="sm" variant="ghost" onClick={() => restore.mutate(p.id)}><ArchiveRestore size={13} /> Restore</Button>
              </div>
            ))}
          </Card>
        </section>
      )}
      <ProjectDialog open={editing !== null} project={editing === "new" ? null : editing} onClose={() => setEditing(null)}
        evenShare={Math.round(goal / Math.max(1, active.length + (editing === "new" ? 1 : 0)))} />
    </div>
  );
}

function Col({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`w-20 text-right ${className}`}>
      <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
      <div className="tabular text-sm">{value}</div>
    </div>
  );
}
