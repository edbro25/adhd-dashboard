import { askConfirm } from "./Confirm";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bot, Check, ExternalLink, Eye, Loader2, ShieldCheck, Unplug } from "lucide-react";
import type { AiSources, IntegrationInfo } from "@shared/types";
import { api, queryClient } from "../lib/api";
import { Button, Card, Input, Toggle } from "./ui";

const KEYS_URL = "https://console.anthropic.com/settings/keys";
const SOURCE_LABELS: { key: keyof AiSources; label: string; hint: string }[] = [
  { key: "tasks", label: "Task titles", hint: "so it can name a concrete first step" },
  { key: "calendar", label: "Calendar event titles and times", hint: "to plan around meetings" },
  { key: "github", label: "GitHub commit, PR and issue titles", hint: "to see where code work stands" },
  { key: "email", label: "Email subjects and sender names", hint: "never email bodies or previews" },
];

/** AI assistant settings: API key, which data may be sent, a preview of exactly what's sent, and spend. */
export function AiCard({ i, onError, onOk }: { i: IntegrationInfo; onError: (m: string) => void; onOk: (m: string) => void }) {
  const [key, setKey] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const connected = i.status === "connected";
  const sources = i.ai?.sources;
  const act = useMutation({
    mutationFn: (v: { path: string; method?: string; json?: unknown }) => api<any>(`/integrations/claude/${v.path}`.replace(/\/$/, ""), { method: v.method ?? "POST", json: v.json }),
    onSettled: () => queryClient.invalidateQueries(),
  });
  const preview = useQuery({ queryKey: ["ai-preview", sources], queryFn: () => api<unknown>("/ai/preview"), enabled: showPreview });

  return (
    <Card className="flex flex-col gap-4 p-5 md:col-span-2">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-raised"><Bot size={19} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{i.name}</h3>
            {connected && <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-good"><Check size={10} /> Connected</span>}
          </div>
          <p className="mt-1 text-sm text-muted">{i.description}</p>
        </div>
      </div>

      {connected ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <span><span className="text-faint">Key</span> {i.account}</span>
          <span><span className="text-faint">Spent this month</span> <span className="tabular">${(i.ai?.spendThisMonthUsd ?? 0).toFixed(2)}</span></span>
          <span className="text-faint">Model: Claude Opus 5.5 · a plan costs a few cents</span>
        </div>
      ) : (
        <div className="rounded-xl bg-raised/70 p-4 text-sm">
          <p className="font-medium">Add your Claude API key</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li>Open <a className="inline-flex items-center gap-1 text-accent hover:underline" href={KEYS_URL} target="_blank" rel="noreferrer">Claude Console → API keys <ExternalLink size={11} /></a> and create a key named "ADHD Dashboard". It's pay-as-you-go: add a few dollars of credit first.</li>
            <li>Paste it below. It's checked for free, stored only on this computer, and never shown again.</li>
          </ol>
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            act.mutate({ path: "connect", json: { token: key.trim() } }, {
              onSuccess: () => { setKey(""); onOk("AI assistant connected. Nothing is sent until you ask for a plan."); },
              onError: (err) => { setFormError((err as Error).message); onError((err as Error).message); },
            });
          }}>
            <Input type="password" autoComplete="off" spellCheck={false} className="min-w-[260px] flex-1 font-mono text-xs" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Claude API key" />
            <Button variant="primary" type="submit" disabled={!key.trim() || act.isPending}>{act.isPending ? <Loader2 size={14} className="animate-spin" /> : null} Connect</Button>
          </form>
          {formError && <p role="alert" className="mt-2 flex items-start gap-2 text-sm text-red-500"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {formError}</p>}
        </div>
      )}

      {sources && (
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted"><ShieldCheck size={13} /> What the assistant may send to Claude (only when you ask)</p>
          <div className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex items-center justify-between text-sm"><span>Project names, targets and tracked minutes <span className="text-xs text-faint">needed to plan</span></span><span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">Always</span></div>
            {SOURCE_LABELS.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-3 text-sm">
                <span>{s.label} <span className="text-xs text-faint">{s.hint}</span></span>
                <Toggle label={s.label} checked={sources[s.key]} onChange={(v) => act.mutate({ path: "", method: "PATCH", json: { sources: { [s.key]: v } } })} />
              </div>
            ))}
          </div>
          <button className="mt-2 inline-flex items-center gap-1.5 text-xs text-accent hover:underline" onClick={() => setShowPreview(!showPreview)}>
            <Eye size={12} /> {showPreview ? "Hide" : "Preview exactly what's sent"}
          </button>
          {showPreview && (
            <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-bg p-3 text-[11px] leading-relaxed text-muted">
              {preview.isLoading ? "Loading…" : JSON.stringify(preview.data, null, 2)}
            </pre>
          )}
        </div>
      )}

      {connected && i.ai?.keySource === "saved" && (
        <div>
          <Button size="sm" variant="ghost" onClick={async () => (await askConfirm("Remove the API key from this computer? Also delete it in Claude Console if you won't use it again.", "Remove key")) && act.mutate({ path: "disconnect" })}>
            <Unplug size={13} /> Remove key
          </Button>
        </div>
      )}
    </Card>
  );
}
