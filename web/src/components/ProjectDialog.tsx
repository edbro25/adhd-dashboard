import { askConfirm } from "./Confirm";
import { useEffect, useState } from "react";
import type { Project } from "@shared/types";
import { api, useApiMutation } from "../lib/api";
import { PROJECT_COLORS } from "../lib/format";
import { Button, ColorPicker, Input, Label, Modal } from "./ui";

/** Create (project = null) or edit a project. */
export function ProjectDialog({ open, project, onClose, evenShare }: { open: boolean; project: Project | null; onClose: () => void; evenShare: number }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? "");
    setColor(project?.color ?? PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]);
    setGoal(project?.dailyGoalMinutes ? String(project.dailyGoalMinutes) : "");
    setError(null);
  }, [open, project]);

  const save = useApiMutation((body: Partial<Project>) =>
    project ? api(`/projects/${project.id}`, { method: "PATCH", json: body }) : api("/projects", { method: "POST", json: body }),
  );
  const archive = useApiMutation(() => api(`/projects/${project!.id}`, { method: "PATCH", json: { archived: true } }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate(
      { name, color, dailyGoalMinutes: goal ? Number(goal) : 0 },
      { onSuccess: onClose, onError: (err) => setError((err as Error).message) },
    );
  };

  return (
    <Modal open={open} onClose={onClose} title={project ? "Edit project" : "New project"}
      footer={
        <>
          {project && (
            <Button variant="danger" className="mr-auto" onClick={async () => (await askConfirm(`Archive ${project.name}? Its history is kept.`, "Archive")) && archive.mutate(undefined, { onSuccess: onClose })}>
              Archive
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" form="project-form" type="submit" disabled={!name.trim() || save.isPending}>{project ? "Save" : "Create"}</Button>
        </>
      }>
      <form id="project-form" onSubmit={submit} className="space-y-4">
        <label className="block">
          <Label>Name</Label>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Side project" maxLength={60} />
        </label>
        <div>
          <Label>Color</Label>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        <label className="block">
          <Label hint={`Leave blank to use an even share of your daily goal (${evenShare} min)`}>Daily target (minutes)</Label>
          <Input type="number" min={0} max={1440} step={5} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={String(evenShare)} />
        </label>
        {error && <p className="text-sm text-red-500">{error}</p>}
      </form>
    </Modal>
  );
}
