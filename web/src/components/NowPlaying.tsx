import { Pause, Play, Square } from "lucide-react";
import { useDashboard, useTimer } from "../lib/api";
import { useLiveDashboard } from "../lib/live";
import { fmtClock } from "../lib/format";
import { Button, Dot } from "./ui";

/** Floating pill showing the active session on every page. */
export function NowPlaying() {
  const live = useLiveDashboard(useDashboard().data);
  const timer = useTimer();
  if (!live || live.timer.status === "idle") return null;
  const p = live.projects.find((x) => x.project.id === live.timer.projectId);
  if (!p) return null;
  const running = live.timer.status === "running";
  return (
    <div className="fixed bottom-16 left-1/2 z-40 flex -translate-x-1/2 animate-fade-up items-center gap-3 rounded-full border border-line bg-panel/95 py-1.5 pl-4 pr-1.5 shadow-2xl backdrop-blur md:bottom-6">
      <span className="relative flex">
        <Dot color={p.project.color} size={10} />
        {running && <span className="absolute inset-0 animate-ping rounded-full opacity-60" style={{ background: p.project.color }} />}
      </span>
      <span className="max-w-[140px] truncate text-sm font-medium">{p.project.name}</span>
      <span className={`tabular font-mono text-sm ${running ? "" : "text-muted"}`}>{fmtClock(live.sessionMs)}</span>
      <div className="flex gap-1">
        {running ? (
          <Button size="icon" variant="subtle" className="rounded-full" onClick={timer.pause} aria-label="Pause"><Pause size={14} /></Button>
        ) : (
          <Button size="icon" variant="primary" className="rounded-full" onClick={timer.resume} aria-label="Resume"><Play size={14} /></Button>
        )}
        <Button size="icon" variant="subtle" className="rounded-full" onClick={timer.stop} aria-label="Stop"><Square size={13} /></Button>
      </div>
    </div>
  );
}
