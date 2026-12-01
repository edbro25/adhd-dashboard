import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_PROFILE, type Profile } from "@shared/persona";
import type { AnalyticsData, CalendarEvent, DashboardData, IntegrationInfo, Project, Settings, Task } from "@shared/types";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, staleTime: 5_000, retry: 1 } },
});

/** The public live demo (GitHub Pages) runs the app's server logic in the browser instead of calling a server. */
export const IS_DEMO = import.meta.env.VITE_DEMO === "1";

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (IS_DEMO) {
    const { demoApi } = await import("../demo/backend"); // only bundled into the demo build
    return demoApi<T>(path, { method: init?.method, json: init?.json });
  }
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const useDashboard = () =>
  useQuery({ queryKey: ["dashboard"], queryFn: () => api<DashboardData>("/dashboard"), refetchInterval: 30_000 });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
/** Your name and the assistant's name, emoji and personality (defaults until settings load). */
export const useProfile = (): Profile => useSettings().data?.profile ?? DEFAULT_PROFILE;
export const useProjects = (all = false) =>
  useQuery({ queryKey: ["projects", all], queryFn: () => api<Project[]>(`/projects${all ? "?all=1" : ""}`) });
export const useTasks = (status?: string) =>
  useQuery({ queryKey: ["tasks", status ?? "all"], queryFn: () => api<Task[]>(`/tasks${status ? `?status=${status}` : ""}`) });
export const useAnalytics = (from: string, to: string) =>
  useQuery({ queryKey: ["analytics", from, to], queryFn: () => api<AnalyticsData>(`/analytics?from=${from}&to=${to}`), placeholderData: (p) => p });

export const useIntegrations = () => useQuery({ queryKey: ["integrations"], queryFn: () => api<IntegrationInfo[]>("/integrations") });
export const useCalendarEvents = (from: string, to: string) =>
  useQuery({ queryKey: ["calendar-events", from, to], queryFn: () => api<CalendarEvent[]>(`/calendar/events?from=${from}&to=${to}`), placeholderData: (p) => p });

/** Invalidate everything derived from time/tasks/projects. Cheap: it's all local. */
export function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export function useTimer() {
  const qc = useQueryClient();
  const set = (d: DashboardData) => {
    qc.setQueryData(["dashboard"], d);
    qc.invalidateQueries({ queryKey: ["analytics"] });
  };
  const m = useMutation({
    mutationFn: (v: { action: "start" | "pause" | "resume" | "stop"; projectId?: number; taskId?: number | null }) =>
      api<DashboardData>(`/timer/${v.action}`, { method: "POST", json: { projectId: v.projectId, taskId: v.taskId } }),
    onSuccess: set,
  });
  return {
    pending: m.isPending,
    start: (projectId: number, taskId?: number | null) => m.mutate({ action: "start", projectId, taskId }),
    pause: () => m.mutate({ action: "pause" }),
    resume: () => m.mutate({ action: "resume" }),
    stop: () => m.mutate({ action: "stop" }),
  };
}

/** Generic mutation that refreshes all queries afterwards. */
export function useApiMutation<V>(fn: (v: V) => Promise<unknown>) {
  const inv = useInvalidate();
  return useMutation({ mutationFn: fn, onSuccess: () => inv() });
}
