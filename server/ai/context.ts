// Builds the exact data the AI assistant sends to Claude. The UI's "Preview what's sent" shows this object verbatim,
// so what you see is what leaves your computer. Nothing is sent that isn't in here.
import type { DB } from "../db";
import { getDashboard } from "../dashboard";
import { getAnalytics } from "../analytics";
import { getSettings, listTasks } from "../repo";
import { recentActivity } from "../github";
import { addDays, dayKey, MIN } from "../time";
import type { AiSources } from "../../shared/types";

const mins = (ms: number) => Math.round(ms / MIN);
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);
const ago = (t: number | null, now: number) => {
  if (!t) return null;
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`;
};

export function buildContext(db: DB, sources: AiSources, opts: { projectId?: number; now?: number } = {}) {
  const now = opts.now ?? Date.now();
  const d = getDashboard(db, now);
  const week = getAnalytics(db, dayKey(addDays(now, -7)), dayKey(addDays(now, -1)), now);
  const nameOf = new Map(d.projects.map((r) => [r.project.id, r.project.name]));
  const share = (p: { dailyGoalMinutes: number }) => p.dailyGoalMinutes || Math.round(d.goalMinutes / Math.max(1, d.projects.length));
  const tasks = sources.tasks ? listTasks(db, { status: "open" }) : [];
  const rows = d.projects.filter((r) => !opts.projectId || r.project.id === opts.projectId);

  const userName = getSettings(db).profile.name;
  return {
    ...(userName ? { userName } : {}),
    now: new Date(now).toLocaleString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }),
    dailyGoalMinutes: d.goalMinutes,
    trackedTodayMinutes: mins(d.todayMs),
    minutesLeftToGoal: Math.max(0, d.goalMinutes - mins(d.todayMs)),
    timerRunningOn: d.timer.status === "running" && d.timer.projectId ? nameOf.get(d.timer.projectId) ?? null : null,
    goalStreakDays: d.streakDays,
    projects: rows.map((r) => ({
      name: r.project.name,
      dailyTargetMinutes: share(r.project),
      trackedTodayMinutes: mins(r.todayMs),
      trackedLast7DaysMinutes: mins(week.totals.byProject[r.project.id] ?? 0),
      lastWorkedOn: ago(r.lastActivityAt, now),
      ...(sources.tasks
        ? {
            currentTask: r.currentTask?.title ?? null,
            openTasks: tasks.filter((t) => t.projectId === r.project.id).slice(0, 8).map((t) => t.title),
          }
        : { openTaskCount: r.openTaskCount }),
      emailsWaitingOnYou: r.emailsWaiting,
      ...(r.dev
        ? {
            github: {
              commitsThisWeek: r.dev.commitsWeek,
              openPullRequests: r.dev.openPrs,
              openIssues: r.dev.openIssues,
              ...(sources.github && r.dev.latest ? { latest: `${r.dev.latest.kind}: ${r.dev.latest.title}` } : {}),
            },
          }
        : {}),
    })),
    ...(sources.calendar
      ? {
          calendar: d.upcoming
            .filter((e) => !opts.projectId || e.projectId === opts.projectId)
            .map((e) => ({
              when: e.allDay ? (dayKey(e.startAt) === d.date ? "today, all day" : "tomorrow, all day") : `${dayKey(e.startAt) === d.date ? "today" : "tomorrow"} ${hhmm(e.startAt)}–${hhmm(e.endAt)}`,
              title: e.title,
              project: e.projectId ? nameOf.get(e.projectId) ?? null : null,
            })),
        }
      : {}),
    ...(sources.email && d.email.connected
      ? {
          emailWaitingOnYou: d.email.waiting
            .filter((t) => !opts.projectId || t.projectId === opts.projectId)
            .map((t) => ({ subject: t.subject, from: t.lastFrom, received: ago(t.lastAt, now), project: t.projectId ? nameOf.get(t.projectId) ?? null : null })),
          emailToFollowUp: d.email.followUps
            .filter((t) => !opts.projectId || t.projectId === opts.projectId)
            .map((t) => ({ subject: t.subject, youWrote: ago(t.lastAt, now), project: t.projectId ? nameOf.get(t.projectId) ?? null : null })),
        }
      : {}),
    ...(sources.github
      ? {
          recentDevelopment: recentActivity(db, 10, opts.projectId).map((a) => ({
            what: `${a.kind}${a.number ? ` #${a.number}` : ""}: ${a.title}`,
            repo: a.repo,
            project: a.projectId ? nameOf.get(a.projectId) ?? null : null,
            byYou: a.isMine,
            when: ago(a.at, now),
          })),
        }
      : {}),
  };
}
export type AiContext = ReturnType<typeof buildContext>;
