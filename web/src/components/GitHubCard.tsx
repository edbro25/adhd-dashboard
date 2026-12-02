import { askConfirm } from "./Confirm";
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, ExternalLink, Github, Loader2, Lock, Plus, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import type { IntegrationAccount, IntegrationInfo } from "@shared/types";
import { api, queryClient, useProjects } from "../lib/api";
import { fmtRelative } from "../lib/format";
import { Button, Card, Input, cn } from "./ui";

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";
const refresh = () => queryClient.invalidateQueries();

/** GitHub: connect with a read-only fine-grained token, then link repositories to projects. */
export function GitHubCard({ i, onError, onOk }: { i: IntegrationInfo; onError: (msg: string) => void; onOk: (msg: string) => void }) {
  const accounts = i.accounts ?? [];
  const [adding, setAdding] = useState(accounts.length === 0);
  const [formError, setFormError] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (v: { path: string; method?: string; json?: unknown }) => api<any>(`/integrations/github/${v.path}`.replace(/\/$/, ""), { method: v.method ?? "POST", json: v.json }),
    onSettled: refresh,
    onError: (e) => onError((e as Error).message),
  });
  const broken = accounts.filter((a) => a.needsReconnect).length;

  return (
    <Card className="flex flex-col gap-4 p-5 md:col-span-2">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-raised"><Github size={19} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">GitHub</h3>
            {accounts.length > 0 && (
              broken === accounts.length ? (
                <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-500">Needs attention</span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-good">
                  <Check size={10} /> {accounts.length === 1 ? "Connected" : `${accounts.length} accounts`}
                </span>
              )
            )}
          </div>
          <p className="mt-1 text-sm text-muted">{i.description}</p>
        </div>
      </div>

      {accounts.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <span><span className="text-faint">Last sync</span> {i.lastSyncAt ? fmtRelative(i.lastSyncAt) : "never"}</span>
            <span className="text-faint">Syncs every 10 min · last 30 days · linked repos only</span>
          </div>
          {accounts.map((a) => <AccountRepos key={a.id} a={a} busy={act.isPending} act={act.mutate} />)}
        </>
      )}

      {adding ? (
        <ConnectForm
          first={accounts.length === 0}
          busy={act.isPending}
          onCancel={accounts.length ? () => setAdding(false) : undefined}
          error={formError}
          onSubmit={(token) => {
            setFormError(null);
            act.mutate(
              { path: "connect", json: { token } },
              { onSuccess: () => { setAdding(false); onOk("GitHub connected and synced."); }, onError: (e) => setFormError((e as Error).message) },
            );
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setAdding(true)}><Plus size={13} /> Add another GitHub account</Button>
          <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: "sync" })} disabled={act.isPending}>
            {act.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sync now
          </Button>
        </div>
      )}
    </Card>
  );
}

function AccountRepos({ a, busy, act }: { a: IntegrationAccount; busy: boolean; act: (v: { path: string; method?: string; json?: unknown }) => void }) {
  const { data: projects = [] } = useProjects();
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState("");
  const repos = a.repos ?? [];
  const linked = repos.filter((r) => r.projectId);
  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (f) return repos.filter((r) => r.fullName.toLowerCase().includes(f));
    return showAll ? repos : linked;
  }, [repos, linked, showAll, filter]);

  return (
    <div className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className={cn("h-2 w-2 shrink-0 rounded-full", a.needsReconnect ? "bg-red-500" : a.error ? "bg-warn" : "bg-good")} />
          <span className="truncate">{a.email}</span>
          <span className="text-xs font-normal text-faint">{repos.length} repos · {linked.length} linked</span>
        </span>
        <Button size="sm" variant="ghost" disabled={busy}
          onClick={async () => (await askConfirm(`Disconnect ${a.email}? Its repositories and activity are removed from this computer.\n\nAlso delete the token on GitHub (Settings → Developer settings → Personal access tokens) so it can't be used again.`, "Disconnect")) && act({ path: "disconnect", json: { account: a.id } })}>
          <Unplug size={13} /> Disconnect
        </Button>
      </div>
      {a.error && (
        <p className="mt-2 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-500">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>{a.error} Use <b>Add another GitHub account</b> with a new token for this account to replace it.</span>
        </p>
      )}

      {repos.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input className="h-8 max-w-[240px] text-xs" placeholder="Find a repository…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter repositories" />
            {!filter && (
              <button className="text-xs text-accent hover:underline" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Show linked only" : `Show all ${repos.length} repositories`}
              </button>
            )}
          </div>
          {visible.length === 0 ? (
            <p className="mt-2 text-xs text-muted">{filter ? "No matching repositories." : "No repositories linked yet. Show all and pick a project for the ones you work on."}</p>
          ) : (
            <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto">
              {visible.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    {r.private && <Lock size={11} className="shrink-0 text-faint" aria-label="Private" />}
                    <a href={r.url ?? undefined} target="_blank" rel="noreferrer" className="truncate hover:underline">{r.fullName}</a>
                    {r.pushedAt && <span className="hidden shrink-0 text-[11px] text-faint sm:inline">pushed {fmtRelative(r.pushedAt)}</span>}
                  </span>
                  <select value={r.projectId ?? ""} disabled={busy} aria-label={`Project for ${r.fullName}`}
                    onChange={(e) => act({ path: "", method: "PATCH", json: { account: a.id, repo: r.fullName, projectId: e.target.value ? Number(e.target.value) : null } })}
                    className="h-7 w-[140px] shrink-0 rounded-md border border-line bg-bg px-1.5 text-xs">
                    <option value="">Not linked</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <span className="hidden w-[72px] shrink-0 whitespace-nowrap text-right text-[10px] text-faint sm:block">{r.projectSource === "auto" && r.projectId ? "auto-matched" : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function ConnectForm({ first, busy, error, onSubmit, onCancel }: { first: boolean; busy: boolean; error: string | null; onSubmit: (token: string) => void; onCancel?: () => void }) {
  const [token, setToken] = useState("");
  return (
    <div className="rounded-xl bg-raised/70 p-4 text-sm">
      <p className="font-medium">{first ? "Connect with a read-only token" : "Add another account"}</p>
      <p className="mt-1 text-muted">
        A fine-grained token can only read, and only the repositories you pick. GitHub's sign-in apps can't offer read-only access to private repos.
        It's stored in your local database, never shown again, and only ever sent to GitHub's own API.
      </p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted">
        <li>Open <a className="inline-flex items-center gap-1 text-accent hover:underline" href={TOKEN_URL} target="_blank" rel="noreferrer">GitHub → New fine-grained token <ExternalLink size={11} /></a> (signed in as the account to connect).</li>
        <li><b className="text-fg">Name</b> it "ADHD Dashboard" and pick an <b className="text-fg">expiration</b> (up to a year; you'll reconnect when it ends).</li>
        <li><b className="text-fg">Resource owner:</b> you, or an organization whose repos you want (one token per owner).</li>
        <li><b className="text-fg">Repository access:</b> "Only select repositories" (or "All repositories").</li>
        <li><b className="text-fg">Permissions → Repository</b>: set <b className="text-fg">Contents</b>, <b className="text-fg">Issues</b> and <b className="text-fg">Pull requests</b> to <b className="text-fg">Read-only</b>. Metadata is added automatically. Nothing else.</li>
        <li>Click <b className="text-fg">Generate token</b>, copy it (starts with <code className="text-fg">github_pat_</code>), and paste it here.</li>
      </ol>
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (token.trim()) onSubmit(token.trim()); }}>
        <Input type="password" autoComplete="off" spellCheck={false} className="min-w-[260px] flex-1 font-mono text-xs" placeholder="github_pat_…" value={token}
          onChange={(e) => setToken(e.target.value)} aria-label="GitHub token" />
        <Button variant="primary" type="submit" disabled={!token.trim() || busy}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} Connect</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </form>
      {error && <p role="alert" className="mt-2 flex items-start gap-2 text-sm text-red-500"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}</p>}
      <p className="mt-2 flex items-center gap-1.5 text-xs text-faint"><ShieldCheck size={12} /> Read-only. ADHD Dashboard never writes to GitHub.</p>
    </div>
  );
}
