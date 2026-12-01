import { NavLink } from "react-router-dom";
import { BarChart3, Bot, CalendarDays, CheckSquare, FolderKanban, LayoutDashboard, Plug, Settings } from "lucide-react";
import { cn } from "./ui";
import { useDashboard } from "../lib/api";
import { useLiveDashboard } from "../lib/live";
import { fmtDuration, pct } from "../lib/format";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/tasks", label: "Tasks", icon: CheckSquare },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/delegate", label: "Delegate", icon: Bot },
  { to: "/integrations", label: "Integrations", icon: Plug },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const live = useLiveDashboard(useDashboard().data);
  const progress = live ? pct(live.todayMs, live.goalMinutes * 60_000) : 0;
  return (
    <>
      {/* Desktop */}
      <aside className="hidden w-[220px] shrink-0 flex-col border-r border-line bg-panel/60 px-3 py-5 md:flex">
        <div className="mb-7 flex items-center gap-2.5 px-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-white">
            <svg viewBox="0 0 32 32" width="16" height="16"><path d="M8 17l5 5 11-12" stroke="currentColor" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <span className="text-[15px] font-semibold tracking-tight">ADHD Dashboard</span>
        </div>
        <nav className="space-y-0.5">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === "/"}
              className={({ isActive }) => cn("flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors", isActive ? "bg-raised text-fg" : "text-muted hover:bg-raised/60 hover:text-fg")}>
              <Icon size={16} strokeWidth={1.8} />
              {label}
              {to === "/delegate" && (live?.agentPending ?? 0) > 0 && (
                <span className="tabular ml-auto rounded-full bg-warn/20 px-1.5 text-[10px] font-semibold text-warn" title="Actions waiting for your approval">{live!.agentPending}</span>
              )}
            </NavLink>
          ))}
        </nav>
        {live && (
          <div className="mt-auto rounded-xl bg-raised/60 p-3">
            <div className="mb-1.5 flex justify-between text-xs text-muted">
              <span>Today</span>
              <span className="tabular">{fmtDuration(live.todayMs)} / {fmtDuration(live.goalMinutes * 60_000, { compact: true })}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, progress)}%`, background: progress >= 100 ? "rgb(var(--good))" : "rgb(var(--accent))" }} />
            </div>
          </div>
        )}
      </aside>
      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel/95 px-1 py-1.5 backdrop-blur md:hidden">
        {NAV.filter((n) => n.to !== "/integrations").map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} aria-label={label}
            className={({ isActive }) => cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg px-0.5 py-1 text-[10px]", isActive ? "text-fg" : "text-faint")}>
            <Icon size={18} />
            <span className="max-w-full truncate">{to === "/" ? "Home" : label}</span>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
