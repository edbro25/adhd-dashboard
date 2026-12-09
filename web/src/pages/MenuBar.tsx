import { useEffect, useRef, useState } from "react";
import { CalendarDays, ExternalLink, Pause, Play, Plus, Smartphone, Sparkles, Square } from "lucide-react";
import { PhoneQr, usePhoneUrl } from "../components/PhoneQr";
import { api, queryClient, useApiMutation, useDashboard, useProfile, useTimer } from "../lib/api";
import { greeting } from "@shared/persona";
import { AssistantAvatar } from "../components/AssistantAvatar";
import { useLiveDashboard } from "../lib/live";
import { fmtClock, fmtDuration, fmtTime, pct } from "../lib/format";
import { Button, cn, Dot, Progress } from "../components/ui";
import { AwayPrompt } from "../components/AwayPrompt";
import { SleepPausePrompt } from "../components/SleepPausePrompt";

/** Talks to the Mac app when running inside it; falls back to plain browser behaviour. */
const tauri = () => (window as any).__TAURI__?.core as { invoke: (cmd: string) => Promise<unknown> } | undefined;
/** Call a Mac-app command. Failures are reported to the server log instead of disappearing silently. */
const native = (cmd: "open_dashboard" | "hide_panel" | "refresh") =>
  tauri()?.invoke(cmd).catch((e: unknown) => {
    void fetch("/api/client-log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "menubar", message: `${cmd} failed: ${String(e)}` }) });
    throw e;
  });

/**
 * Compact panel shown from the macOS menu bar (also viewable at /menubar in a browser).
 * Everything here is one glance: today's total, goal progress, one-tap project timers, quick task.
 */
export default function MenuBar() {
  const q = useDashboard();
  const live = useLiveDashboard(q.data);
  const t = useTimer();
  const profile = useProfile();
  const phoneUrl = usePhoneUrl();
  const [showQr, setShowQr] = useState(false);
  const showQrRef = useRef(false);
  showQrRef.current = showQr;
  const [title, setTitle] = useState("");
  const [pid, setPid] = useState<number | "">("");
  const input = useRef<HTMLInputElement>(null);
  const addTask = useApiMutation((b: { title: string; projectId: number }) => api("/tasks", { method: "POST", json: b }));
  const inApp = !!tauri();
  const [openError, setOpenError] = useState(false);
  const openDashboard = async () => {
    setOpenError(false);
    if (!inApp) return void window.open("/", "_blank");
    try {
      await native("open_dashboard");
    } catch {
      setOpenError(true);
    }
  };

  useEffect(() => {
    // Transparent window: the rounded panel below is the only visible surface.
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const onShow = () => queryClient.invalidateQueries();
    // Esc closes the QR overlay first, then the panel.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (showQrRef.current) setShowQr(false);
      else void native("hide_panel")?.catch(() => undefined);
    };
    window.addEventListener("panel-shown", onShow);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("panel-shown", onShow);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Tell the tray to refresh its title whenever the timer changes.
  const timerKey = q.data ? `${q.data.timer.status}:${q.data.timer.projectId}` : "";
  useEffect(() => {
    if (timerKey) native("refresh")?.catch(() => undefined);
  }, [timerKey]);

  // Once per load, confirm the panel can talk to the Mac app (shows up in the server log either way).
  useEffect(() => {
    if (!inApp) return;
    native("refresh")?.then(
      () => void fetch("/api/client-log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "menubar", message: "app bridge ok" }) }),
      () => undefined,
    );
  }, [inApp]);

  const shell = (children: React.ReactNode) => (
    <div className={cn("flex h-screen flex-col", inApp && "p-2")}>
      <div className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel text-fg", inApp ? "rounded-[14px] border border-line shadow-2xl" : "mx-auto my-6 w-[344px] rounded-2xl border border-line")}>
        {children}
      </div>
    </div>
  );

  if (!live) return shell(<div className="m-auto text-sm text-muted">{q.isError ? "Dashboard server isn't running." : "Loading…"}</div>);

  const goalMs = live.goalMinutes * 60_000;
  const progress = pct(live.todayMs, goalMs);
  const done = progress >= 100;
  const focus = live.focus && live.projects.find((r) => r.project.id === live.focus!.projectId);
  const activeRow = live.projects.find((r) => r.project.id === live.timer.projectId);
  const projectForTask = pid || live.focus?.projectId || live.projects[0]?.project.id;

  return shell(
    <>
      {/* Today */}
      <div className="px-4 pb-3 pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-xs text-muted" title={new Date(live.liveNow).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}>
            {profile.name ? (
              <span className="inline-flex items-center gap-1.5">
                <AssistantAvatar size={18} />
                {greeting(new Date(live.liveNow).getHours(), profile.name)}
              </span>
            ) : (
              new Date(live.liveNow).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })
            )}
          </span>
          <span className={cn("tabular text-xs", done ? "font-medium text-good" : "text-muted")}>
            {done ? "Goal reached" : `${fmtDuration(goalMs - live.todayMs)} to go`}
          </span>
        </div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="tabular text-3xl font-semibold tracking-tight">{fmtDuration(live.todayMs)}</span>
          <span className="tabular text-sm text-muted">/ {fmtDuration(goalMs, { compact: true })} · {progress}%</span>
        </div>
        <Progress className="mt-2.5" value={progress} color={done ? "rgb(var(--good))" : undefined} />
      </div>

      {/* Timer paused because the Mac slept or shut down */}
      <SleepPausePrompt data={live} compact onChanged={() => native("refresh")} />

      {/* Pending "you were away" question from idle detection */}
      <AwayPrompt data={live} compact onResolved={() => native("refresh")} />

      {/* Active session */}
      {activeRow && live.timer.status !== "idle" && (
        <div className="mx-3 mb-2 flex items-center gap-2.5 rounded-xl bg-raised px-3 py-2">
          <Dot color={activeRow.project.color} size={9} />
          <span className="flex-1 truncate text-sm font-medium">{activeRow.project.name}</span>
          <span className={cn("tabular font-mono text-sm", live.timer.status === "paused" && "text-muted")}>{fmtClock(live.sessionMs)}</span>
          {live.timer.status === "running" ? (
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={t.pause} aria-label="Pause"><Pause size={14} /></Button>
          ) : (
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={t.resume} aria-label="Resume"><Play size={14} /></Button>
          )}
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={t.stop} aria-label="Stop"><Square size={12} /></Button>
        </div>
      )}

      {/* Focus suggestion */}
      {focus && live.timer.projectId !== focus.project.id && (
        <button onClick={() => t.start(focus.project.id, focus.currentTask?.id)}
          className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-left text-xs hover:bg-accent/15">
          <Sparkles size={13} className="mt-0.5 shrink-0 text-accent" />
          <span>
            <span className="font-medium">Next: {live.focus!.minutes} min on {focus.project.name}.</span>{" "}
            <span className="text-muted">{live.focus!.reason}</span>
          </span>
        </button>
      )}

      {/* Next calendar event (today only) */}
      {(() => {
        const next = live.upcoming.find((e) => !e.allDay && e.endAt > live.liveNow && new Date(e.startAt).toDateString() === new Date(live.liveNow).toDateString());
        if (!next) return null;
        const ongoing = next.startAt <= live.liveNow;
        const color = live.projects.find((r) => r.project.id === next.projectId)?.project.color;
        return (
          <div className="mx-3 mb-2 flex items-center gap-2 px-1 text-xs text-muted">
            <CalendarDays size={13} className="shrink-0" style={color ? { color } : undefined} />
            <span className="truncate"><span className="font-medium text-fg">{ongoing ? "Now" : fmtTime(next.startAt)}</span> · {next.title}</span>
          </div>
        );
      })()}

      {/* Projects */}
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
        {live.projects.map((r) => {
          const mine = live.timer.projectId === r.project.id;
          const running = mine && live.timer.status === "running";
          const share = r.project.dailyGoalMinutes || Math.round(live.goalMinutes / Math.max(1, live.projects.length));
          return (
            <li key={r.project.id}>
              <button
                onClick={() => (running ? t.pause() : mine && live.timer.status === "paused" ? t.resume() : t.start(r.project.id, r.currentTask?.id))}
                className={cn("group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-raised", running && "bg-raised/70")}
                aria-label={`${running ? "Pause" : "Start"} ${r.project.name}`}>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors"
                  style={{ background: running ? r.project.color : `${r.project.color}26`, color: running ? "white" : r.project.color }}>
                  {running ? <Pause size={12} /> : <Play size={12} className="translate-x-[1px]" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{r.project.name}</span>
                    <span className="tabular shrink-0 text-xs text-muted">{fmtDuration(r.todayMs)} <span className="text-faint">/ {share}m</span></span>
                  </span>
                  <span className="mt-1 block h-1 overflow-hidden rounded-full bg-line">
                    <span className="block h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, pct(r.todayMs, share * 60_000))}%`, background: r.project.color }} />
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {/* Quick task */}
      <form className="flex gap-1.5 border-t border-line px-3 py-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && projectForTask) addTask.mutate({ title, projectId: projectForTask }, { onSuccess: () => setTitle("") });
        }}>
        <input ref={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Quick task…" aria-label="Quick task"
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 text-sm placeholder:text-faint focus:border-accent focus:outline-none" />
        <select value={projectForTask ?? ""} onChange={(e) => setPid(Number(e.target.value))} aria-label="Project"
          className="h-8 w-[104px] rounded-lg border border-line bg-bg px-1.5 text-xs">
          {live.projects.map((r) => <option key={r.project.id} value={r.project.id}>{r.project.name}</option>)}
        </select>
        <Button type="submit" size="icon" variant="subtle" className="h-8 w-8 shrink-0" disabled={!title.trim()} aria-label="Add task"><Plus size={14} /></Button>
      </form>
      {addTask.isSuccess && !title && <p className="-mt-1 px-4 pb-1 text-[11px] text-good">Task added.</p>}

      {/* Footer */}
      <div className="flex items-center justify-between border-t border-line px-3 py-2">
        <span className="text-[11px] text-faint">Score {live.score}{live.streakDays > 0 && ` · ${live.streakDays}-day streak`}</span>
        {openError && <span className="text-[11px] text-red-500">Couldn't open. Go to localhost:3000</span>}
        <div className="flex items-center gap-0.5">
          {phoneUrl && (
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setShowQr(true)} aria-label="Open on your phone" title="Open on your phone">
              <Smartphone size={14} />
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={openDashboard}>
            Open dashboard <ExternalLink size={12} />
          </Button>
        </div>
      </div>
      {showQr && phoneUrl && <PhoneQr url={phoneUrl} via={phoneUrl.includes(".ts.net") ? "tailscale" : "cloudflare"} onClose={() => setShowQr(false)} />}
    </>,
  );
}
