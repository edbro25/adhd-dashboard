import { useEffect, useState } from "react";
import type { DashboardData } from "@shared/types";

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * The server computes totals at `data.now`. While a timer runs we add the elapsed time
 * client-side every second, so the UI ticks without polling.
 */
export function useLiveDashboard(data: DashboardData | undefined) {
  const now = useNow(1000);
  if (!data) return undefined;
  const t = data.timer;
  const running = t.status === "running";
  const extra = running ? Math.max(0, now - data.now) : 0;
  const projects = data.projects.map((p) =>
    running && p.project.id === t.projectId
      ? { ...p, todayMs: p.todayMs + extra, weekMs: p.weekMs + extra, monthMs: p.monthMs + extra, lifetimeMs: p.lifetimeMs + extra, lastActivityAt: now }
      : p,
  );
  const sessionMs =
    t.status === "idle" ? 0 : t.sessionAccumulatedMs + (running && t.segmentStartedAt ? now - t.segmentStartedAt : 0);
  return { ...data, projects, todayMs: data.todayMs + extra, sessionMs, liveNow: now };
}
export type LiveDashboard = NonNullable<ReturnType<typeof useLiveDashboard>>;
