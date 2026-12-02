import { askConfirm } from "../components/Confirm";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Bot, CalendarDays, Check, Github, Loader2, Mail, Plus, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import type { IntegrationInfo } from "@shared/types";
import { api, queryClient, useIntegrations } from "../lib/api";
import { fmtRelative } from "../lib/format";
import { Button, Card, cn } from "../components/ui";
import { GitHubCard } from "../components/GitHubCard";
import { AiCard } from "../components/AiCard";

const ICONS: Record<string, typeof Bot> = { calendar: CalendarDays, dev: Github, email: Mail, ai: Bot };
const refresh = () => queryClient.invalidateQueries();

export default function Integrations() {
  const { data = [] } = useIntegrations();
  const [params, setParams] = useSearchParams();
  const [banner, setBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Coming back from Google's sign-in page.
  useEffect(() => {
    const connected = params.get("connected");
    const error = params.get("error");
    if (connected) setBanner({ kind: "ok", text: `${data.find((i) => i.id === connected)?.name ?? "Integration"} connected and synced.` });
    if (error) setBanner({ kind: "error", text: error });
    if (connected || error) {
      setParams({}, { replace: true });
      refresh();
    }
  }, [params, data, setParams]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Optional plugins that bring your other tools into the dashboard. The core works without any of them.
          Everything is read-only, and tokens stay in your local database. They never reach the browser or the repository.
        </p>
      </header>
      {banner && (
        <div className={cn("flex items-start gap-2 rounded-xl px-4 py-3 text-sm", banner.kind === "ok" ? "bg-good/10 text-good" : "bg-red-500/10 text-red-500")}>
          {banner.kind === "ok" ? <Check size={16} className="mt-0.5" /> : <AlertTriangle size={16} className="mt-0.5" />}
          <span className="flex-1">{banner.text}</span>
          <button className="text-xs opacity-70 hover:opacity-100" onClick={() => setBanner(null)}>Dismiss</button>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {data.map((i) =>
          i.id === "claude" ? (
            <AiCard key={i.id} i={i} onError={(text) => setBanner({ kind: "error", text })} onOk={(text) => setBanner({ kind: "ok", text })} />
          ) : i.id === "github" ? (
            <GitHubCard key={i.id} i={i} onError={(text) => setBanner({ kind: "error", text })} onOk={(text) => setBanner({ kind: "ok", text })} />
          ) : i.available ? (
            <LiveCard key={i.id} i={i} onError={(text) => setBanner({ kind: "error", text })} />
          ) : (
            <ComingSoon key={i.id} i={i} />
          ),
        )}
      </div>
      <p className="text-xs text-faint">Building an integration? See <code>docs/INTEGRATIONS.md</code>.</p>
    </div>
  );
}

function Header({ i, badge }: { i: IntegrationInfo; badge: React.ReactNode }) {
  const Icon = ICONS[i.category] ?? Bot;
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-raised"><Icon size={19} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{i.name}</h3>
          {badge}
        </div>
        <p className="mt-1 text-sm text-muted">{i.description}</p>
      </div>
    </div>
  );
}

function Scopes({ i }: { i: IntegrationInfo }) {
  return (
    <div className="space-y-1.5 text-xs">
      <p className="flex items-center gap-1.5 font-medium text-muted"><ShieldCheck size={13} /> {i.status === "connected" ? "Has access to" : "Will ask for"}</p>
      {i.scopes.map((s) => (
        <p key={s.id} className="pl-5 text-faint">{s.description} {s.write ? <span className="text-warn">(can change data)</span> : <span>(read-only)</span>}</p>
      ))}
    </div>
  );
}

function LiveCard({ i, onError }: { i: IntegrationInfo; onError: (msg: string) => void }) {
  const act = useMutation({
    mutationFn: (v: { path: string; method?: string; json?: unknown }) => api<any>(`/integrations/${i.id}/${v.path}`.replace(/\/$/, ""), { method: v.method ?? "POST", json: v.json }),
    onSettled: refresh,
    onError: (e) => onError((e as Error).message),
  });
  const connect = (account?: string) =>
    act.mutate({ path: "connect", json: account ? { account } : {} }, { onSuccess: (r: { authUrl: string | null }) => r.authUrl && (window.location.href = r.authUrl) });

  const accounts = i.accounts ?? [];
  const connected = accounts.length > 0;
  const broken = accounts.filter((a) => a.needsReconnect).length;
  const badge = !connected ? null : broken === accounts.length ? (
    <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-500">Needs attention</span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-good">
      <Check size={10} /> {accounts.length === 1 ? "Connected" : `${accounts.length} accounts`}
    </span>
  );

  return (
    <Card className="flex flex-col gap-4 p-5 md:col-span-2">
      <Header i={i} badge={badge} />

      {i.missingEnv.length > 0 && !connected ? (
        <SetupSteps missing={i.missingEnv} />
      ) : connected ? (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <span><span className="text-faint">Last sync</span> {i.lastSyncAt ? fmtRelative(i.lastSyncAt) : "never"}</span>
            <span className="text-faint">Syncs every 10 min · {i.category === "email" ? "last 14 days" : "30 days back, 30 ahead"}</span>
          </div>
          {i.lastError && <p className="flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {i.lastError}</p>}

          <div className="space-y-3">
            {accounts.map((a) => (
              <div key={a.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", a.needsReconnect ? "bg-red-500" : a.error ? "bg-warn" : "bg-good")} />
                    <span className="truncate">{a.email}</span>
                  </span>
                  <div className="flex gap-1">
                    {a.needsReconnect && <Button variant="primary" size="sm" onClick={() => connect(a.email)} disabled={act.isPending}>Reconnect</Button>}
                    {!a.needsReconnect && a.canWrite === false && (
                      <Button size="sm" variant="ghost" disabled={act.isPending} title="Needed only for delegated tasks; each use still asks for your approval"
                        onClick={() => act.mutate({ path: "connect", json: { account: a.email, upgrade: i.category === "email" ? "drafts" : "events" } }, { onSuccess: (r: { authUrl: string | null }) => r.authUrl && (window.location.href = r.authUrl) })}>
                        {i.category === "email" ? "Allow drafts" : "Allow adding events"}
                      </Button>
                    )}
                    {a.canWrite && <span className="self-center text-[11px] text-faint">{i.category === "email" ? "drafts allowed" : "can add events"}</span>}
                    <Button size="sm" variant="ghost" disabled={act.isPending}
                      onClick={async () => (await askConfirm(`Disconnect ${a.email}? Its synced events are removed from this computer and access is revoked at Google.`, "Disconnect")) && act.mutate({ path: "disconnect", json: { account: a.id } })}>
                      <Unplug size={13} /> Disconnect
                    </Button>
                  </div>
                </div>
                {a.error && (
                  <p className={cn("mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-xs", a.needsReconnect ? "bg-red-500/10 text-red-500" : "bg-warn/10 text-warn")}>
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {a.error}
                  </p>
                )}
                {a.threads !== undefined && <p className="mt-1 pl-4 text-xs text-faint">{a.threads} thread{a.threads === 1 ? "" : "s"} from the last 14 days</p>}
                {a.calendars && a.calendars.length > 0 && (
                  <div className="mt-2 grid gap-1 sm:grid-cols-2">
                    {a.calendars.map((c) => (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-raised"
                        title={c.duplicateOf ? `Also in ${c.duplicateOf}: shown once, from that account` : undefined}>
                        <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={c.selected} disabled={act.isPending}
                          onChange={(e) => {
                            const ids = a.calendars!.filter((x) => (x.id === c.id ? e.target.checked : x.selected)).map((x) => x.id);
                            act.mutate({ path: "", method: "PATCH", json: { account: a.id, selectedCalendarIds: ids } });
                          }} />
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color ?? "rgb(var(--faint))" }} />
                        <span className={cn("truncate", c.duplicateOf && "text-muted")}>{c.name}</span>
                        {c.duplicateOf && <span className="shrink-0 text-[10px] text-faint">shown via other account</span>}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <p className="text-xs text-faint">
            {i.category === "email"
              ? <>Emails link to a project when the subject or sender mentions it (e.g. "Walmart pricing" → Walmart). Change any link from the dashboard's Inbox card. Only metadata and Gmail's short preview are stored; never message bodies. </>
              : <>Events link to a project automatically when the title contains the project's name (e.g. "SPAT review" → SPAT). Change any link on the Calendar page. </>}
            Each extra account must be listed as a test user in your Google Cloud project.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => connect()} disabled={act.isPending}><Plus size={13} /> Add another Google account</Button>
            <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: "sync" })} disabled={act.isPending}>
              {act.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sync now
            </Button>
          </div>
        </>
      ) : (
        <>
          <Scopes i={i} />
          {i.category === "email" && (
            <p className="rounded-lg bg-raised/70 px-3 py-2 text-xs text-muted">
              First, enable the <a className="text-accent hover:underline" href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">Gmail API</a> in
              the same Google Cloud project you used for Calendar. Every address you connect must be listed as a test user there.
            </p>
          )}
          <div><Button variant="primary" onClick={() => connect()} disabled={act.isPending}>{act.isPending ? <Loader2 size={14} className="animate-spin" /> : null} Connect {i.name}</Button></div>
        </>
      )}
    </Card>
  );
}

function SetupSteps({ missing }: { missing: string[] }) {
  return (
    <div className="rounded-xl bg-raised/70 p-4 text-sm">
      <p className="font-medium">One-time setup: create your own Google OAuth client</p>
      <p className="mt-1 text-muted">Your data goes straight from Google to this computer, so you use your own credentials. No shared app or server sits in between. It takes about 5 minutes.</p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted">
        <li>Open <a className="text-accent hover:underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud Console</a> and create a project (any name).</li>
        <li>Enable the <a className="text-accent hover:underline" href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noreferrer">Google Calendar API</a>.</li>
        <li>Under <b className="text-fg">Google Auth Platform → Audience</b>, choose External and add your own email as a test user.</li>
        <li>Under <b className="text-fg">Clients</b>, create an OAuth client of type <b className="text-fg">Desktop app</b>.</li>
        <li>Copy its ID and secret into <code className="text-fg">.env</code> in the project folder, then restart the app:</li>
      </ol>
      <pre className="mt-2 overflow-x-auto rounded-lg bg-bg px-3 py-2 text-xs text-fg">{missing.map((k) => `${k}=…`).join("\n")}</pre>
      <p className="mt-2 text-xs text-faint">Full guide: docs/GOOGLE_CALENDAR.md</p>
    </div>
  );
}

function ComingSoon({ i }: { i: IntegrationInfo }) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <Header i={i} badge={<span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span>} />
      <Scopes i={i} />
    </Card>
  );
}
