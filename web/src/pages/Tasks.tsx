import { askConfirm } from "../components/Confirm";
import { useMemo, useState } from "react";
import { Circle, CircleDot, CheckCircle2, Play, Star, Trash2, Plus } from "lucide-react";
import type { Task, TaskStatus } from "@shared/types";
import { api, useApiMutation, useProjects, useTasks, useTimer } from "../lib/api";
import { fmtRelative } from "../lib/format";
import { Button, Card, Dot, Empty, Input, Segmented, cn } from "../components/ui";

const NEXT: Record<TaskStatus, TaskStatus> = { todo: "doing", doing: "done", done: "todo" };

export default function Tasks() {
  const { data: projects = [] } = useProjects();
  const { data: tasks = [] } = useTasks();
  const [view, setView] = useState<"open" | "done">("open");
  const [filter, setFilter] = useState<number | "all">("all");
  const [title, setTitle] = useState("");
  const [newPid, setNewPid] = useState<number | "">("");
  const timer = useTimer();

  const add = useApiMutation((b: { title: string; projectId: number; dueDate?: string | null }) => api("/tasks", { method: "POST", json: b }));
  const patch = useApiMutation(({ id, ...b }: Partial<Task> & { id: number }) => api(`/tasks/${id}`, { method: "PATCH", json: b }));
  const del = useApiMutation((id: number) => api(`/tasks/${id}`, { method: "DELETE" }));

  const byProject = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const visible = tasks.filter((t) => byProject.has(t.projectId) && (filter === "all" || t.projectId === filter) && (view === "done" ? t.status === "done" : t.status !== "done"));
  const groups = projects.filter((p) => filter === "all" || p.id === filter).map((p) => ({ p, items: visible.filter((t) => t.projectId === p.id) })).filter((g) => g.items.length);
  const pid = newPid || (filter !== "all" ? filter : projects[0]?.id);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="mt-1 text-sm text-muted">Click the circle to move a task along: to do → doing → done. Star marks the task shown on the project card.</p>
        </div>
        <Segmented value={view} onChange={setView} options={[{ value: "open", label: "Open" }, { value: "done", label: "Completed" }]} />
      </header>

      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim() && pid) add.mutate({ title, projectId: pid }, { onSuccess: () => setTitle("") }); }}>
        <Input className="min-w-[220px] flex-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task and press Enter…" aria-label="New task" />
        <select className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" value={pid ?? ""} onChange={(e) => setNewPid(Number(e.target.value))} aria-label="Project for new task">
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <Button variant="primary" type="submit" disabled={!title.trim()}><Plus size={14} /> Add</Button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        <Chip active={filter === "all"} onClick={() => setFilter("all")}>All projects</Chip>
        {projects.map((p) => <Chip key={p.id} active={filter === p.id} onClick={() => setFilter(p.id)}><Dot color={p.color} /> {p.name}</Chip>)}
      </div>

      {groups.length === 0 ? (
        <Empty title={view === "open" ? "No open tasks" : "Nothing completed yet"}>{view === "open" ? "Enjoy the clear head, or add something above." : undefined}</Empty>
      ) : (
        groups.map(({ p, items }) => (
          <Card key={p.id} className="overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-medium"><Dot color={p.color} /> {p.name} <span className="text-faint">{items.length}</span></div>
            <ul className="divide-y divide-line">
              {items.map((t) => (
                <li key={t.id} className="group flex items-center gap-3 px-4 py-2.5">
                  <button onClick={() => patch.mutate({ id: t.id, status: NEXT[t.status] })} aria-label={`Mark ${NEXT[t.status]}`} className="shrink-0 text-muted hover:text-fg">
                    {t.status === "done" ? <CheckCircle2 size={18} style={{ color: p.color }} /> : t.status === "doing" ? <CircleDot size={18} style={{ color: p.color }} /> : <Circle size={18} />}
                  </button>
                  <span className={cn("flex-1 truncate text-sm", t.status === "done" && "text-muted line-through decoration-faint")}>{t.title}</span>
                  {t.status === "doing" && <span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">Doing</span>}
                  {t.status === "done" ? (
                    <span className="text-xs text-faint">{fmtRelative(t.completedAt)}</span>
                  ) : (
                    <>
                      <button onClick={() => patch.mutate({ id: t.id, isCurrent: true })} aria-label="Set as current task" title="Show on project card"
                        className={cn("shrink-0", t.isCurrent ? "text-warn" : "text-faint opacity-0 hover:text-fg group-hover:opacity-100")}>
                        <Star size={15} fill={t.isCurrent ? "currentColor" : "none"} />
                      </button>
                      <Button size="sm" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={() => timer.start(p.id, t.id)}><Play size={12} /> Track</Button>
                    </>
                  )}
                  <button onClick={async () => (await askConfirm("Delete this task?", "Delete")) && del.mutate(t.id)} className="shrink-0 text-faint opacity-0 hover:text-red-500 group-hover:opacity-100" aria-label="Delete task"><Trash2 size={14} /></button>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs transition", active ? "border-fg/30 bg-raised text-fg" : "border-line text-muted hover:text-fg")}>
      {children}
    </button>
  );
}
