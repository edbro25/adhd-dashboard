import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Bot, Check, Mail, Star } from "lucide-react";
import type { DashboardData, EmailThread, Project } from "@shared/types";
import { api, queryClient } from "../lib/api";
import { fmtRelative } from "../lib/format";
import { Card, Dot, SectionTitle, cn } from "./ui";

/**
 * Inbox triage, ADHD-style: only two short lists. "Waiting on you" (someone else wrote last, and it matters)
 * and "Follow up" (you wrote last, no reply in 3+ days). Done hides a thread until a new message arrives.
 */
export function InboxCard({ data, projects, now }: { data: DashboardData; projects: Project[]; now: number }) {
  const { waiting, followUps } = data.email;
  const byId = new Map(projects.map((p) => [p.id, p]));
  const multi = new Set([...waiting, ...followUps].map((t) => t.account)).size > 1;

  return (
    <Card className="p-5 lg:col-span-2">
      <SectionTitle action={<Link to="/integrations" className="text-xs text-muted hover:text-fg">Accounts →</Link>}>Inbox</SectionTitle>
      {waiting.length === 0 && followUps.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted"><Mail size={14} /> Nothing waiting on you, and no follow-ups due.</p>
      ) : (
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          <Section title="Waiting on you" empty="Nothing waiting on you." threads={waiting} byId={byId} projects={projects} now={now} multi={multi} />
          <Section title="Follow up" hint="you wrote last · no reply in 3+ days" empty="No follow-ups due." threads={followUps} byId={byId} projects={projects} now={now} multi={multi} />
        </div>
      )}
    </Card>
  );
}

function Section({ title, hint, empty, threads, byId, projects, now, multi }: {
  title: string; hint?: string; empty: string; threads: EmailThread[]; byId: Map<number, Project>; projects: Project[]; now: number; multi: boolean;
}) {
  return (
    <section>
      <p className="mb-1.5 text-xs font-medium text-muted">
        {title} <span className="tabular text-faint">{threads.length || ""}</span>
        {hint && <span className="ml-1 font-normal text-faint">· {hint}</span>}
      </p>
      {threads.length === 0 ? <p className="text-sm text-faint">{empty}</p> : (
        <ul className="space-y-0.5">{threads.map((t) => <Row key={t.id} t={t} p={t.projectId ? byId.get(t.projectId) : undefined} projects={projects} now={now} multi={multi} />)}</ul>
      )}
    </section>
  );
}

function Row({ t, p, projects, now, multi }: { t: EmailThread; p?: Project; projects: Project[]; now: number; multi: boolean }) {
  const navigate = useNavigate();
  const update = useMutation({
    mutationFn: (body: { projectId?: number | null; done?: boolean }) => api<DashboardData>(`/email/threads/${encodeURIComponent(t.id)}`, { method: "PATCH", json: body }),
    onSuccess: (d) => queryClient.setQueryData(["dashboard"], d),
  });
  return (
    <li className={cn("group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-raised/60", update.isPending && "opacity-50")}>
      {p ? <Dot color={p.color} /> : <span className="h-2 w-2 shrink-0 rounded-full border border-faint" />}
      <a href={t.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1" title={t.snippet ?? undefined}>
        <span className="flex items-center gap-1.5">
          {t.starred && <Star size={11} className="shrink-0 fill-warn text-warn" />}
          <span className={cn("truncate", t.unread && "font-semibold")}>{t.subject}</span>
          {t.messageCount > 1 && <span className="shrink-0 text-[11px] text-faint">{t.messageCount}</span>}
        </span>
        <span className="block truncate text-xs text-faint">
          {t.lastFrom}{multi && <> · {t.account}</>}
        </span>
      </a>
      <select value={t.projectId ?? ""} aria-label={`Project for ${t.subject}`} disabled={update.isPending}
        onChange={(e) => update.mutate({ projectId: e.target.value ? Number(e.target.value) : null })}
        className="hidden h-7 w-[110px] shrink-0 rounded-md border border-line bg-bg px-1 text-xs group-hover:block focus:block">
        <option value="">No project</option>
        {projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <span className="w-14 shrink-0 text-right text-xs text-faint group-hover:hidden">{fmtRelative(t.lastAt, now)}</span>
      <button onClick={() => navigate(`/delegate?thread=${encodeURIComponent(t.id)}&prompt=${encodeURIComponent(t.lastIsMine ? `Draft a friendly follow-up on "${t.subject}"` : `Draft a reply to ${t.lastFrom ?? "them"} about "${t.subject}"`)}`)}
        title="Delegate: let your assistant draft a reply for your approval" aria-label={`Delegate a reply to ${t.subject}`}
        className="shrink-0 rounded-md p-1 text-faint opacity-0 hover:bg-raised hover:text-accent focus:opacity-100 group-hover:opacity-100">
        <Bot size={14} />
      </button>
      <button onClick={() => update.mutate({ done: true })} disabled={update.isPending} title="Done: hide until a new message arrives" aria-label={`Mark ${t.subject} done`}
        className="shrink-0 rounded-md p-1 text-faint opacity-0 hover:bg-raised hover:text-good focus:opacity-100 group-hover:opacity-100">
        <Check size={14} />
      </button>
    </li>
  );
}
