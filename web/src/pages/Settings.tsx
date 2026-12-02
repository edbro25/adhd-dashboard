import { askConfirm } from "../components/Confirm";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import type { Settings } from "@shared/types";
import type { RemoteStatus } from "../../../server/remote";
import { APP_ICON_MAX, APP_ICON_SIZE, ASSISTANT_EMOJIS, AVATAR_MAX, AVATAR_SIZE, PERSONALITIES, assistantLine, greeting, type Personality, type Profile } from "@shared/persona";
import { squareImage } from "../lib/image";
import { AssistantAvatar } from "../components/AssistantAvatar";
import { api, IS_DEMO, useApiMutation, useSettings } from "../lib/api";
import { Button, Card, cn, Input, Label, Segmented, Toggle } from "../components/ui";

export default function SettingsPage() {
  const { data: s } = useSettings();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api<Settings>("/settings", { method: "PATCH", json: patch }),
    onSuccess: (d) => { qc.setQueryData(["settings"], d); qc.invalidateQueries({ queryKey: ["dashboard"] }); },
  });
  const removeSample = useApiMutation(() => api("/data/remove-sample", { method: "POST" }));
  const loadSample = useApiMutation(() => api("/data/load-sample", { method: "POST" }));
  const [goal, setGoal] = useState("");
  useEffect(() => { if (s) setGoal(String(s.dailyGoalMinutes)); }, [s?.dailyGoalMinutes]);
  if (!s) return null;
  const n = s.notifications;
  const setN = (patch: Partial<Settings["notifications"]>) => save.mutate({ notifications: { ...n, ...patch } });
  const setType = (k: keyof Settings["notifications"]["types"], v: boolean) => setN({ types: { ...n.types, [k]: v } });
  const perm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <ProfileSection profile={s.profile} save={(profile) => save.mutate({ profile } as Partial<Settings>)} goalMin={s.dailyGoalMinutes} />

      {!IS_DEMO && <HomeIconSection />}

      <Section title="Daily goal" desc="Combined time across all projects, not per project.">
        <div className="flex items-center gap-2">
          <Input type="number" min={0} max={1440} step={15} value={goal} onChange={(e) => setGoal(e.target.value)} className="w-28" aria-label="Daily goal minutes" />
          <span className="text-sm text-muted">minutes ({(Number(goal) / 60 || 0).toFixed(1)} h)</span>
          <Button variant="primary" size="sm" className="ml-auto" disabled={Number(goal) === s.dailyGoalMinutes} onClick={() => save.mutate({ dailyGoalMinutes: Number(goal) })}>Save</Button>
        </div>
      </Section>

      <Section title="Away from your Mac" desc="Needs the menu bar app. When you step away while a timer runs, it asks on your return whether to keep or discard that time.">
        <Row label="Ask after this much inactivity">
          <select value={s.idleDetectMinutes} onChange={(e) => save.mutate({ idleDetectMinutes: Number(e.target.value) })}
            className="h-8 rounded-lg border border-line bg-bg px-2 text-sm" aria-label="Idle detection threshold">
            {[0, 5, 10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m === 0 ? "Off" : `${m} minutes`}</option>)}
          </select>
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Theme">
          <Segmented value={s.theme} onChange={(theme) => save.mutate({ theme })} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }]} />
        </Row>
        <Row label="Week starts on">
          <Segmented value={String(s.weekStartsOn) as "0" | "1"} onChange={(v) => save.mutate({ weekStartsOn: Number(v) as 0 | 1 })} options={[{ value: "1", label: "Monday" }, { value: "0", label: "Sunday" }]} />
        </Row>
      </Section>

      <Section title="Notifications" desc="Gentle nudges, never nagging. Quiet hours mute everything except celebrations.">
        <Row label="Show nudges on the dashboard"><Toggle label="Nudges" checked={n.enabled} onChange={(v) => setN({ enabled: v })} /></Row>
        {!("__TAURI__" in window) && ( // the Mac app sends macOS notifications instead
        <Row label="Desktop notifications" hint={perm === "denied" ? "Blocked in browser settings" : perm === "unsupported" ? "Not supported here" : undefined}>
          {perm === "default" && n.browser ? (
            <Button size="sm" onClick={() => Notification.requestPermission().then(() => setN({}))}>Allow in browser</Button>
          ) : (
            <Toggle label="Desktop notifications" checked={n.browser && perm === "granted"} onChange={async (v) => {
              if (v && perm !== "granted") await Notification.requestPermission();
              setN({ browser: v });
            }} />
          )}
        </Row>
        )}
        <Row label="macOS notifications" hint="from the menu bar app"><Toggle label="macOS notifications" checked={n.native} onChange={(v) => setN({ native: v })} /></Row>
        <div className="grid grid-cols-2 gap-3 pt-1">
          <label><Label>Quiet hours start</Label><Input type="time" value={n.quietHoursStart} onChange={(e) => setN({ quietHoursStart: e.target.value })} /></label>
          <label><Label>Quiet hours end</Label><Input type="time" value={n.quietHoursEnd} onChange={(e) => setN({ quietHoursEnd: e.target.value })} /></label>
          <label><Label>Idle reminder after (min)</Label><Input type="number" min={15} step={15} value={n.idleReminderMinutes} onChange={(e) => setN({ idleReminderMinutes: Number(e.target.value) })} /></label>
          <label><Label>"Almost there" at (min left)</Label><Input type="number" min={5} step={5} value={n.nearGoalMinutes} onChange={(e) => setN({ nearGoalMinutes: Number(e.target.value) })} /></label>
        </div>
        <div className="space-y-2.5 pt-2">
          <Row label="Project not touched today"><Toggle label="Neglected project" checked={n.types.neglectedProject} onChange={(v) => setType("neglectedProject", v)} /></Row>
          <Row label="Close to daily goal"><Toggle label="Near goal" checked={n.types.nearGoal} onChange={(v) => setType("nearGoal", v)} /></Row>
          <Row label="Daily goal reached"><Toggle label="Goal reached" checked={n.types.goalReached} onChange={(v) => setType("goalReached", v)} /></Row>
          <Row label="No progress for a while"><Toggle label="Idle" checked={n.types.idle} onChange={(v) => setType("idle", v)} /></Row>
          <Row label="Project emails waiting on you"><Toggle label="Email" checked={n.types.email} onChange={(v) => setType("email", v)} /></Row>
          <Row label="Meeting starting in 15 minutes"><Toggle label="Meetings" checked={n.types.meeting} onChange={(v) => setType("meeting", v)} /></Row>
          <Row label="Weekly summary (first morning of the week)" hint={<WeeklyPreview />}><Toggle label="Weekly summary" checked={n.types.weeklySummary} onChange={(v) => setType("weeklySummary", v)} /></Row>
          <Row label="Projects piling up open tasks"><Toggle label="Open tasks" checked={n.types.openTasks} onChange={(v) => setType("openTasks", v)} /></Row>
        </div>
      </Section>

      <RemoteAccessSection />

      <Section title="Your data" desc="Everything stays in one file on this computer. Nothing is uploaded.">
        <DataPath />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={async () => {
            const data = await api<unknown>("/data/export");
            const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
            const link = Object.assign(document.createElement("a"), { href: url, download: `adhd-dashboard-${new Date().toISOString().slice(0, 10)}.json` });
            link.click();
            URL.revokeObjectURL(url);
          }}><Download size={13} /> Export JSON</Button>
          <Button size="sm" onClick={async () => (await askConfirm("Remove all sample time entries and sample tasks? Your own tracked time and projects stay.", "Remove")) && removeSample.mutate(undefined)}>Remove sample data</Button>
          <Button size="sm" variant="ghost" onClick={() => loadSample.mutate(undefined)}>Reload sample data</Button>
        </div>
        {(removeSample.isSuccess || loadSample.isSuccess) && <p className="text-xs text-good">Done.</p>}
      </Section>
    </div>
  );
}

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {desc && <p className="mt-0.5 text-sm text-muted">{desc}</p>}
      </div>
      {children}
    </Card>
  );
}
/** Your name, and the assistant's name, emoji and personality, with a live preview of how it greets you. */
function ProfileSection({ profile, save, goalMin }: { profile: Profile; save: (p: Partial<Profile>) => void; goalMin: number }) {
  const [name, setName] = useState(profile.name);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [assistant, setAssistant] = useState(profile.assistantName);
  useEffect(() => setName(profile.name), [profile.name]);
  useEffect(() => setAssistant(profile.assistantName), [profile.assistantName]);
  const commitName = () => name.trim() !== profile.name && save({ name });
  const commitAssistant = () => assistant.trim() && assistant.trim() !== profile.assistantName && save({ assistantName: assistant });
  const hour = new Date().getHours();
  const draft: Profile = { ...profile, name: name.trim(), assistantName: assistant.trim() || profile.assistantName };
  const sample = (personality: Personality) =>
    assistantLine({ ...draft, personality }, { hour: 10, todayMin: 0, goalMin, running: false, streakDays: 0 }, "preview");

  return (
    <Section title="You & your assistant" desc="What to call you, and who's cheering you on. Used for greetings, nudges and the AI assistant.">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5">
          <Label>Your name</Label>
          <Input value={name} maxLength={40} placeholder="e.g. Ed" onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
        </label>
        <label className="space-y-1.5">
          <Label>Assistant's name</Label>
          <Input value={assistant} maxLength={24} placeholder="Juno" onChange={(e) => setAssistant(e.target.value)} onBlur={commitAssistant} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
        </label>
      </div>

      <div className="space-y-1.5">
        <Label>Avatar</Label>
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Assistant avatar">
          {profile.assistantAvatar && (
            <button role="radio" aria-checked className="rounded-full ring-2 ring-accent" title="Your photo">
              <AssistantAvatar size={40} profile={profile} />
            </button>
          )}
          {ASSISTANT_EMOJIS.map((e) => {
            const on = !profile.assistantAvatar && profile.assistantEmoji === e;
            return (
              <button
                key={e}
                role="radio"
                aria-checked={on}
                onClick={() => save({ assistantEmoji: e, assistantAvatar: "" })}
                className={cn("grid h-10 w-10 place-items-center rounded-full bg-raised text-xl transition", on ? "ring-2 ring-accent" : "opacity-70 hover:opacity-100")}
              >
                {e}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            <Upload size={13} /> {uploading ? "Preparing…" : profile.assistantAvatar ? "Change photo" : "Upload your own"}
          </Button>
          {profile.assistantAvatar && (
            <Button size="sm" variant="ghost" onClick={() => save({ assistantAvatar: "" })}>Remove photo</Button>
          )}
          <span className="text-xs text-faint">Square works best. Stays on this Mac; never sent to the AI.</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/heic,image/heif,image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setUploadError(null);
              setUploading(true);
              try {
                save({ assistantAvatar: await squareImage(file, { size: AVATAR_SIZE, max: AVATAR_MAX }) });
              } catch (err) {
                setUploadError((err as Error).message);
              } finally {
                setUploading(false);
              }
            }}
          />
        </div>
        {uploadError && <p role="alert" className="text-xs text-red-500">{uploadError}</p>}
      </div>

      <div className="space-y-1.5">
        <Label>Personality</Label>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Assistant personality">
          {(Object.keys(PERSONALITIES) as Personality[]).map((k) => (
            <button
              key={k}
              role="radio"
              aria-checked={profile.personality === k}
              onClick={() => save({ personality: k })}
              className={cn("rounded-xl border p-3 text-left transition", profile.personality === k ? "border-accent bg-accent/10" : "border-line hover:bg-raised/60")}
            >
              <span className="block text-sm font-medium">{PERSONALITIES[k].label}</span>
              <span className="block text-xs text-muted">{PERSONALITIES[k].blurb}</span>
              <span className="mt-1.5 block text-xs italic text-faint">“{sample(k)}”</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl bg-raised/60 p-4" aria-live="polite">
        <p className="text-[11px] uppercase tracking-wider text-faint">Preview</p>
        <div className="mt-2 flex items-center gap-3">
          <AssistantAvatar profile={draft} className="h-14 w-14 text-3xl shadow-lg shadow-black/25" />
          <div className="min-w-0">
            <p className="text-xl font-semibold tracking-tight">{greeting(hour, draft.name)}</p>
            <p className="mt-0.5 text-sm text-muted"><span className="font-medium text-fg">{draft.assistantName}:</span> {sample(draft.personality)}</p>
          </div>
        </div>
      </div>
    </Section>
  );
}

/** The picture iPhone uses when you "Add to Home Screen". Served by this Mac only (/api/app-icon). */
function HomeIconSection() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["app-icon"], queryFn: () => api<{ custom: boolean }>("/app-icon/info") });
  const [version, setVersion] = useState(0); // bust the preview's cache after a change
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["app-icon"] }); setVersion((v) => v + 1); };

  return (
    <Section title="Home screen icon" desc="The picture your iPhone shows when you add the dashboard to your Home Screen. Stays on this Mac.">
      <div className="flex flex-wrap items-center gap-4">
        <img src={`/api/app-icon?v=${version}`} alt="Home screen icon" className="h-20 w-20 rounded-[22%] object-cover shadow-lg shadow-black/25 ring-1 ring-line" />
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              <Upload size={13} /> {busy ? "Preparing…" : data?.custom ? "Change icon" : "Upload your own"}
            </Button>
            {data?.custom && (
              <Button size="sm" variant="ghost" onClick={async () => { await api("/app-icon", { method: "DELETE" }); done(); }}>Use default</Button>
            )}
          </div>
          <p className="max-w-sm text-xs text-faint">Square works best. iPhone rounds the corners for you.</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/heic,image/heif,image/*"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setError(null);
            setBusy(true);
            try {
              await api("/app-icon", { method: "PUT", json: { image: await squareImage(file, { size: APP_ICON_SIZE, max: APP_ICON_MAX, opaque: true }) } });
              done();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      <div className="rounded-lg bg-raised/60 px-3 py-2 text-xs text-muted">
        <b className="text-fg">On your iPhone:</b> open the dashboard in Safari → <b>Share</b> → <b>Add to Home Screen</b>.
        Already added? iPhone keeps the icon from when you added it: press and hold the old one → <b>Remove App</b> (it only removes the shortcut), then add it again.
      </div>
    </Section>
  );
}

const GUIDE = "https://github.com/edbro25/adhd-dashboard/blob/main/docs/REMOTE_ACCESS.md";

/** Open the dashboard on your phone or another computer while this Mac is awake: Tailscale (free) or a Cloudflare Tunnel. */
function RemoteAccessSection() {
  const { data: r } = useQuery({ queryKey: ["remote-access"], queryFn: () => api<RemoteStatus>("/remote-access"), refetchInterval: 15_000 });
  const [copied, setCopied] = useState(false);
  if (!r) return null;
  const ts = r.tailscale;
  const serveCmd = `"${ts.cli ?? "tailscale"}" serve --bg 3000`;

  let dot = "bg-faint";
  let body: React.ReactNode = "Off. Only this Mac can open the dashboard.";
  if (ts.url && ts.funnel) {
    dot = "bg-red-500";
    body = <>Tailscale <b>Funnel</b> is on, which makes the address public. The app refuses those requests, but turn Funnel off: <code className="text-xs">tailscale funnel reset</code></>;
  } else if (ts.url) {
    dot = "bg-good";
    body = <>On, private to your devices: <a className="text-accent hover:underline" href={ts.url} target="_blank" rel="noreferrer">{ts.url.replace("https://", "")}</a>. Open it on any phone or computer signed in to your Tailscale.</>;
  } else if (ts.installed && ts.loggedIn) {
    dot = "bg-warn";
    body = (
      <span className="space-y-2">
        <span className="block">Tailscale is signed in. One last step: run this once in Terminal.</span>
        <button
          className="block w-full break-all rounded-lg bg-raised/60 px-3 py-2 text-left font-mono text-xs hover:bg-raised"
          onClick={() => navigator.clipboard?.writeText(serveCmd).then(() => setCopied(true))}
          title="Copy"
        >
          {serveCmd} <span className="text-faint">{copied ? "copied" : "(click to copy)"}</span>
        </button>
      </span>
    );
  } else if (ts.installed) {
    dot = "bg-warn";
    body = "Tailscale is installed but not signed in. Open Tailscale from the menu bar and log in.";
  }

  const cf: Record<RemoteStatus["state"], string> = {
    off: "",
    "needs-access": "Cloudflare tunnel is set up, but Cloudflare Access isn't, so it stays closed.",
    "missing-cloudflared": "Cloudflare: cloudflared isn't installed (brew install cloudflared).",
    starting: "Cloudflare: connecting…",
    connected: `Cloudflare: on${r.hostname ? ` at ${r.hostname}` : ""}, behind your Cloudflare login.`,
    error: `Cloudflare: can't connect${r.error ? ` (${r.error})` : ""}. Retrying.`,
  };

  return (
    <Section title="Access from anywhere" desc="Open this dashboard on your phone or another computer while this Mac is awake. Your data stays on this Mac.">
      {r.viewer.remote && (
        <p className="rounded-lg bg-raised/60 px-3 py-2 text-sm">
          You're viewing remotely{r.viewer.email ? ` as ${r.viewer.email}` : ""}{r.viewer.via ? ` via ${r.viewer.via === "tailscale" ? "Tailscale" : "Cloudflare"}` : ""}.
          Connecting accounts only works on the Mac itself.
        </p>
      )}
      <div className="flex items-start gap-2 text-sm">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1">{body}</span>
      </div>
      {cf[r.state] && <p className="text-sm text-muted">{cf[r.state]}</p>}
      <a className="inline-block text-sm text-accent hover:underline" href={GUIDE} target="_blank" rel="noreferrer">
        {ts.url ? "Setup guide" : "How to set it up (free, about 10 min)"}
      </a>
    </Section>
  );
}

function DataPath() {
  const { data } = useQuery({ queryKey: ["data-info"], queryFn: () => api<{ path: string }>("/data/info") });
  return data ? <p className="break-all rounded-lg bg-raised/60 px-3 py-2 font-mono text-xs text-muted">{data.path}</p> : null;
}

function WeeklyPreview() {
  const [text, setText] = useState<string | null>(null);
  return text ? (
    <span className="mt-1 block max-w-md text-xs text-muted">{text}</span>
  ) : (
    <button className="text-xs text-accent hover:underline" onClick={() => api<{ title: string; body: string }>("/summary/weekly").then((w) => setText(`${w.title}. ${w.body}`))}>
      Preview
    </button>
  );
}

function Row({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}{hint && <span className="ml-2 text-xs text-faint">{hint}</span>}</span>
      {children}
    </div>
  );
}
