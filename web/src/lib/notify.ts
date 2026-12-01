import { useEffect, useRef } from "react";
import { useDashboard, useSettings } from "./api";

/**
 * Turns server-computed insights into OS notifications (when the user allowed it).
 * Each insight fires at most once per day. Phase 2 swaps this for native macOS notifications via Tauri.
 */
export function useNotifier() {
  const { data } = useDashboard();
  const { data: settings } = useSettings();
  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    if ("__TAURI__" in window) return; // the Mac app sends native notifications itself
    if (!data || !settings?.notifications.enabled || !settings.notifications.browser) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const key = `notified:${data.date}`;
    const stored = new Set<string>(JSON.parse(localStorage.getItem(key) ?? "[]"));
    for (const i of data.insights) {
      if (stored.has(i.id) || seen.current.has(i.id) || i.kind === "streak") continue;
      new Notification("ADHD Dashboard", { body: i.message, tag: i.id, silent: i.level !== "celebrate" });
      stored.add(i.id);
      seen.current.add(i.id);
    }
    localStorage.setItem(key, JSON.stringify([...stored]));
  }, [data?.insights, settings]);
}
