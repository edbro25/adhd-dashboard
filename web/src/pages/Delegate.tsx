import { AssistantName } from "../components/AssistantName";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bot, Calendar, Check, ChevronDown, ExternalLink, GitPullRequest, ListTodo, Loader2, Mail, MessageSquare, Send, X } from "lucide-react";
import type { AgentAction, AgentRun } from "@shared/types";
import { api, queryClient, useIntegrations } from "../lib/api";
import { fmtRelative } from "../lib/format";
import { Button, Card, Empty, Input, cn } from "../components/ui";
import { fmtCost } from "../components/BriefingCard";

const EXAMPLES = [
  "Draft a reply to the latest email waiting on me",
  "Block an hour tomorrow morning for my most behind project",
  "Turn the open issues on my busiest repo into dashboard tasks",
  "File a GitHub issue to follow up on what's blocking SPAT",
];

/** Hand off a task; the agent prepares it and every action waits here for your approval. */
export default function Delegate() {
  const [params, setParams] = useSearchParams();
  const [prompt, setPrompt] = useState("");
  const [threadId, setThreadId] = useState<string | null>(null);
  const { data: integrations = [] } = useIntegrations();
  const ai = integrations.find((i) => i.id === "claude");
  const runs = useQuery({
    queryKey: ["agent-runs"],
    queryFn: () => api<AgentRun[]>("/agent/runs"),
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === "running") ? 1500 : false),
  });
  const start = useMutation({
    mutationFn: (body: { prompt: string; threadId?: string }) => api<AgentRun>("/agent/runs", { method: "POST", json: body }),
    onSuccess: () => { setPrompt(""); setThreadId(null); queryClient.invalidateQueries({ queryKey: ["agent-runs"] }); },
  });

  // Arriving from "Delegate" on an email.
  useEffect(() => {
    const p = params.get("prompt");
    if (p) {
      setPrompt(p);
      setThreadId(params.get("thread"));
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Delegate</h1>
        <p className="mt-1 text-sm text-muted">
          Hand off a task to <AssistantName emoji />. It gathers what it needs and prepares the work: email drafts, tasks, GitHub issues, focus blocks.
          <b className="text-fg"> Nothing happens until you approve each action</b>, and you can edit it first.
        </p>
      </header>

      {ai?.status !== "connected" ? (
        <Empty icon={<Bot size={28} />} title="Connect the AI assistant first">
          Add your Claude API key under <Link to="/integrations" className="text-accent hover:underline">Integrations → AI assistant</Link>.
        </Empty>
      ) : (
        <Card className="p-4">
          <form onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) start.mutate({ prompt, ...(threadId ? { threadId } : {}) }); }} className="space-y-3">
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} maxLength={2000} aria-label="What should I take care of?"
              placeholder="What should I take care of? e.g. “Reply to Jane: numbers by Thursday, and add a task to send them”"
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim()) start.mutate({ prompt, ...(threadId ? { threadId } : {}) }); }}
              className="w-full resize-y rounded-lg border border-line bg-bg px-3 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none" />
            {threadId && <p className="flex items-center gap-1.5 text-xs text-muted"><Mail size={12} /> About an email from your Inbox card <button type="button" className="text-faint hover:text-fg" onClick={() => setThreadId(null)} aria-label="Detach email"><X size={12} /></button></p>}
            <div className="flex flex-wrap items-center gap-2">
              {!prompt && EXAMPLES.map((x) => (
                <button key={x} type="button" onClick={() => setPrompt(x)} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:border-faint hover:text-fg">{x}</button>
              ))}
              <Button variant="primary" type="submit" className="ml-auto" disabled={!prompt.trim() || start.isPending}>
                {start.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Delegate
              </Button>
            </div>
            {start.isError && <p role="alert" className="text-sm text-red-500">{(start.error as Error).message}</p>}
            <p className="text-[11px] text-faint"><AssistantName /> may read the data sources you've allowed under Integrations → AI assistant. Each task costs a few cents.</p>
          </form>
        </Card>
      )}

      {(runs.data ?? []).length === 0 ? null : (
        <div className="space-y-3">{runs.data!.map((r) => <RunCard key={r.id} run={r} />)}</div>
      )}
    </div>
  );
}

function RunCard({ run }: { run: AgentRun }) {
  const [showSteps, setShowSteps] = useState(false);
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium">{run.prompt}</p>
        <span className="shrink-0 text-xs text-faint">{fmtRelative(run.createdAt)}</span>
      </div>
      {run.status === "running" ? (
        <p className="mt-2 flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> Working on it… {run.steps.length > 0 && `(${run.steps.length} step${run.steps.length === 1 ? "" : "s"})`}</p>
      ) : run.status === "failed" ? (
        <p className="mt-2 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {run.error}</p>
      ) : (
        run.summary && <p className="mt-2 text-sm text-muted">{run.summary}</p>
      )}

      {run.actions.length > 0 && <div className="mt-3 space-y-2">{run.actions.map((a) => <ActionCard key={a.id} a={a} />)}</div>}

      <div className="mt-3 flex items-center gap-3 text-[11px] text-faint">
        {run.steps.length > 0 && (
          <button className="inline-flex items-center gap-1 hover:text-fg" onClick={() => setShowSteps(!showSteps)}>
            <ChevronDown size={12} className={cn("transition-transform", showSteps && "rotate-180")} /> What it looked at ({run.steps.length})
          </button>
        )}
        {run.status !== "running" && <span>{fmtCost(run.costUsd)}</span>}
      </div>
      {showSteps && (
        <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-muted">
          {run.steps.map((s, i) => <li key={i} className={cn(!s.ok && "text-red-500")}>{s.tool}({Object.keys(s.input).length ? JSON.stringify(s.input) : ""})</li>)}
        </ul>
      )}
    </Card>
  );
}

const KIND: Record<AgentAction["kind"], { label: string; icon: typeof Mail; fields: { key: string; label: string; multiline?: boolean }[] }> = {
  gmail_draft: { label: "Gmail draft (saved to Drafts, never sent)", icon: Mail, fields: [{ key: "to", label: "To" }, { key: "subject", label: "Subject" }, { key: "body", label: "Message", multiline: true }] },
  task_create: { label: "New task", icon: ListTodo, fields: [{ key: "title", label: "Task" }] },
  task_update: { label: "Update task", icon: ListTodo, fields: [{ key: "title", label: "New title" }, { key: "status", label: "Status" }] },
  github_issue: { label: "GitHub issue", icon: GitPullRequest, fields: [{ key: "title", label: "Title" }, { key: "body", label: "Description", multiline: true }] },
  github_comment: { label: "GitHub comment", icon: MessageSquare, fields: [{ key: "body", label: "Comment", multiline: true }] },
  calendar_block: { label: "Calendar focus block", icon: Calendar, fields: [{ key: "title", label: "Title" }] },
};

function context(a: AgentAction): string {
  const p = a.payload as Record<string, any>;
  switch (a.kind) {
    case "gmail_draft": return `From ${p.account}${p.threadSubject ? ` · reply in “${p.threadSubject}”` : ""}`;
    case "task_create": return `In ${p.project}${p.makeCurrent ? " · set as current task" : ""}`;
    case "task_update": return `“${p.taskTitle}”`;
    case "github_issue": return p.repo;
    case "github_comment": return `${p.repo}#${p.number}${p.about ? ` · ${p.about}` : ""}`;
    case "calendar_block": {
      const s = new Date(p.start), e = new Date(p.end);
      return `${s.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${s.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}–${e.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${p.project ? ` · ${p.project}` : ""}`;
    }
  }
}

function ActionCard({ a }: { a: AgentAction }) {
  const k = KIND[a.kind];
  const [edits, setEdits] = useState<Record<string, string>>({});
  const value = (key: string) => edits[key] ?? String((a.payload as Record<string, unknown>)[key] ?? "");
  const decide = useMutation({
    mutationFn: (v: "approve" | "reject") => api<AgentAction>(`/agent/actions/${a.id}/${v}`, { method: "POST", json: v === "approve" ? { edits } : {} }),
    onSettled: () => { queryClient.invalidateQueries({ queryKey: ["agent-runs"] }); queryClient.invalidateQueries({ queryKey: ["dashboard"] }); },
  });
  const open = a.status === "pending" || a.status === "failed";
  const Icon = k.icon;

  return (
    <div className={cn("rounded-xl border p-3", a.status === "done" ? "border-good/30 bg-good/5" : a.status === "rejected" ? "border-line opacity-60" : "border-line bg-raised/40")}>
      <div className="flex items-center gap-2 text-xs">
        <Icon size={13} className="text-muted" />
        <span className="font-medium">{k.label}</span>
        <span className="truncate text-faint">{context(a)}</span>
        <span className="ml-auto shrink-0">
          {a.status === "done" && <span className="inline-flex items-center gap-1 text-good"><Check size={12} /> Done</span>}
          {a.status === "rejected" && <span className="text-faint">Rejected</span>}
          {a.status === "pending" && <span className="text-warn">Waiting for you</span>}
        </span>
      </div>
      <div className="mt-2 space-y-2">
        {k.fields.filter((f) => (a.payload as Record<string, unknown>)[f.key] !== null && (a.payload as Record<string, unknown>)[f.key] !== undefined).map((f) => (
          <label key={f.key} className="block">
            <span className="mb-0.5 block text-[11px] text-faint">{f.label}</span>
            {open ? (
              f.multiline ? (
                <textarea value={value(f.key)} onChange={(e) => setEdits({ ...edits, [f.key]: e.target.value })} rows={Math.min(12, Math.max(3, value(f.key).split("\n").length + 1))}
                  className="w-full resize-y rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm focus:border-accent focus:outline-none" />
              ) : (
                <Input value={value(f.key)} onChange={(e) => setEdits({ ...edits, [f.key]: e.target.value })} className="h-8" />
              )
            ) : (
              <p className="whitespace-pre-wrap text-sm">{value(f.key)}</p>
            )}
          </label>
        ))}
      </div>
      {a.error && open && <p role="alert" className="mt-2 flex items-start gap-2 text-sm text-red-500"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {a.error}</p>}
      {a.result?.url && <a href={a.result.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline">Open <ExternalLink size={11} /></a>}
      {a.result?.note && !a.result.url && <p className="mt-2 text-xs text-good">{a.result.note}</p>}
      {open && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="primary" onClick={() => decide.mutate("approve")} disabled={decide.isPending}>
            {decide.isPending ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {a.status === "failed" ? "Try again" : "Approve"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => decide.mutate("reject")} disabled={decide.isPending}><X size={13} /> Reject</Button>
        </div>
      )}
    </div>
  );
}
