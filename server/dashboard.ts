import type { DB } from "./db";
import { getSettings, getTimer, listProjects, toTask } from "./repo";
import { dayKey, effectiveEnd, HOUR, MIN, overlap, startOfDay, startOfMonth, startOfWeek, addDays } from "./time";
import { upcomingEvents } from "./calendar";
import { getAway } from "./away";
import { devSummaries, recentActivity } from "./github";
import { followUps, hasEmail, waitingByProject, waitingOnYou } from "./email";
import { pendingCount } from "./agent/queue";
import { getSleepPause } from "./sleep";
import { nudgeCopy } from "../shared/persona";
import type { CalendarEvent, DashboardData, FocusSuggestion, Insight, Project, ProjectToday, Settings } from "../shared/types";

/** Each project's share of the combined goal: its own target, or an even split. */
export function projectShareMinutes(p: Project, goalMinutes: number, activeCount: number): number {
  if (p.dailyGoalMinutes > 0) return p.dailyGoalMinutes;
  return activeCount ? Math.round(goalMinutes / activeCount) : 0;
}

/**
 * Today's Focus: "what should I work on right now?"
 * Pick the project furthest below its share (untouched first, then least-recently active).
 */
export function computeFocus(
  rows: { project: Project; todayMs: number; lastActivityAt: number | null }[],
  goalMinutes: number,
  totalTodayMs: number,
): FocusSuggestion | null {
  const remainingTotal = Math.max(0, goalMinutes * MIN - totalTodayMs);
  if (!rows.length || remainingTotal === 0) return null;
  const scored = rows
    .map((r) => {
      const shareMs = projectShareMinutes(r.project, goalMinutes, rows.length) * MIN;
      return { ...r, shareMs, deficit: shareMs - r.todayMs };
    })
    .filter((r) => r.deficit > 0)
    .sort(
      (a, b) =>
        Number(a.todayMs > 0) - Number(b.todayMs > 0) || // untouched today first
        b.deficit - a.deficit ||
        (a.lastActivityAt ?? 0) - (b.lastActivityAt ?? 0),
    );
  const pick = scored[0];
  if (!pick) return null;
  const minutes = Math.max(5, Math.round(Math.min(pick.deficit, remainingTotal) / MIN / 5) * 5);
  const reason =
    pick.todayMs === 0
      ? `You haven't started ${pick.project.name} today.`
      : `${pick.project.name} is ${Math.round(pick.deficit / MIN)} min short of its ${Math.round(pick.shareMs / MIN)}-min share.`;
  return { projectId: pick.project.id, minutes, reason };
}

/** 75% goal progress + 25% coverage (projects touched / active). Purely from tracked time. */
export function computeScore(todayMs: number, goalMinutes: number, touched: number, active: number) {
  const goal = goalMinutes > 0 ? Math.min(1, todayMs / (goalMinutes * MIN)) : 1;
  const coverage = active ? touched / active : 0;
  return { score: Math.round(goal * 75 + coverage * 25), goal: Math.round(goal * 100), coverage: Math.round(coverage * 100) };
}

export function inQuietHours(settings: Settings, now: number): boolean {
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  const d = new Date(now);
  const cur = d.getHours() * 60 + d.getMinutes();
  const a = toMin(settings.notifications.quietHoursStart);
  const b = toMin(settings.notifications.quietHoursEnd);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}

export function buildInsights(
  settings: Settings,
  rows: ProjectToday[],
  todayMs: number,
  lastActivityAt: number | null,
  running: boolean,
  streakDays: number,
  now: number,
  upcoming: CalendarEvent[] = [],
): Insight[] {
  const n = settings.notifications;
  const say = nudgeCopy(settings.profile);
  const out: Insight[] = [];
  const goalMs = settings.dailyGoalMinutes * MIN;
  const remaining = goalMs - todayMs;
  if (goalMs > 0 && remaining <= 0 && n.types.goalReached)
    out.push({ id: "goal", kind: "goalReached", level: "celebrate", message: say.goalReached });
  else if (goalMs > 0 && remaining <= n.nearGoalMinutes * MIN && n.types.nearGoal)
    out.push({ id: "near", kind: "nearGoal", level: "nudge", message: say.nearGoal(Math.ceil(remaining / MIN)) });

  const hour = new Date(now).getHours();
  if (n.types.neglectedProject && hour >= 12)
    for (const r of rows.filter((r) => r.todayMs === 0).slice(0, 2))
      out.push({ id: `neg-${r.project.id}`, kind: "neglectedProject", level: "nudge", projectId: r.project.id, message: `You haven't worked on ${r.project.name} today.` });

  if (n.types.idle && !running && lastActivityAt && now - lastActivityAt > n.idleReminderMinutes * MIN && remaining > 0 && hour >= 9) {
    const hrs = Math.floor((now - lastActivityAt) / HOUR);
    out.push({ id: "idle", kind: "idle", level: "nudge", message: `No progress logged in ${hrs >= 1 ? `${hrs} hour${hrs > 1 ? "s" : ""}` : "a while"}.` });
  }

  if (n.types.openTasks) {
    const busiest = [...rows].sort((a, b) => b.openTaskCount - a.openTaskCount)[0];
    if (busiest && busiest.openTaskCount >= 4)
      out.push({ id: `tasks-${busiest.project.id}`, kind: "openTasks", level: "info", projectId: busiest.project.id, message: `${busiest.project.name} has ${busiest.openTaskCount} open tasks.` });
  }
  if (n.types.email)
    for (const r of rows.filter((r) => r.emailsWaiting > 0).sort((a, b) => b.emailsWaiting - a.emailsWaiting).slice(0, 2))
      out.push({
        id: `email-${r.project.id}-${r.emailsWaiting}`, kind: "email", level: "nudge", projectId: r.project.id,
        message: `${r.project.name}: ${r.emailsWaiting} email${r.emailsWaiting === 1 ? "" : "s"} waiting on you.`,
      });
  if (n.types.meeting) {
    // A timed event starting in the next 15 minutes.
    const soon = upcoming.find((e) => !e.allDay && e.startAt > now && e.startAt - now <= 15 * MIN);
    if (soon) {
      const mins = Math.max(1, Math.round((soon.startAt - now) / MIN));
      out.push({ id: `meeting-${soon.id}`, kind: "meeting", level: "nudge", projectId: soon.projectId ?? undefined, message: `${soon.title} starts in ${mins} min.` });
    }
  }
  if (streakDays >= 3)
    out.push({ id: "streak", kind: "streak", level: "celebrate", message: say.streak(streakDays) });

  // Quiet hours suppress nudges (celebrations still show in-app).
  return inQuietHours(settings, now) ? out.filter((i) => i.level !== "nudge") : out;
}

export function getDashboard(db: DB, now = Date.now()): DashboardData {
  const settings = getSettings(db);
  const projects = listProjects(db);
  const today0 = startOfDay(now);
  const week0 = startOfWeek(now, settings.weekStartsOn);
  const month0 = startOfMonth(now);
  const earliest = Math.min(week0, month0);

  // Totals per project for today/week/month from entries overlapping the earliest window.
  const entries = db
    .prepare("SELECT * FROM time_entries WHERE ended_at IS NULL OR ended_at > ? ORDER BY started_at")
    .all(earliest) as any[];
  const agg = new Map<number, { today: number; week: number; month: number }>();
  const timeline: DashboardData["timeline"] = [];
  const byId = new Map(projects.map((p) => [p.id, p]));
  for (const e of entries) {
    const end = effectiveEnd(e.started_at, e.ended_at, now);
    const a = agg.get(e.project_id) ?? { today: 0, week: 0, month: 0 };
    a.today += overlap(e.started_at, end, today0, now + 1);
    a.week += overlap(e.started_at, end, week0, now + 1);
    a.month += overlap(e.started_at, end, month0, now + 1);
    agg.set(e.project_id, a);
    const p = byId.get(e.project_id);
    if (p && end > today0)
      timeline.push({
        id: e.id, projectId: e.project_id, taskId: e.task_id, startedAt: Math.max(e.started_at, today0),
        endedAt: e.ended_at, note: e.note, source: e.source, projectName: p.name, color: p.color,
      });
  }

  // Lifetime totals (closed entries) + last activity, in one grouped query.
  const life = new Map(
    (db
      .prepare("SELECT project_id, SUM(MIN(ended_at, started_at + 43200000) - started_at) ms, MAX(COALESCE(ended_at, started_at)) last FROM time_entries WHERE ended_at IS NOT NULL GROUP BY project_id")
      .all() as { project_id: number; ms: number; last: number }[]).map((r) => [r.project_id, r]),
  );
  const timer = getTimer(db);
  const openTasks = db.prepare("SELECT project_id, COUNT(*) c FROM tasks WHERE status != 'done' GROUP BY project_id").all() as { project_id: number; c: number }[];
  const openCount = new Map(openTasks.map((r) => [r.project_id, r.c]));
  const currentTasks = new Map(
    (db.prepare("SELECT * FROM tasks WHERE is_current = 1 AND status != 'done'").all() as any[]).map((r) => [r.project_id, toTask(r)]),
  );

  const dev = devSummaries(db, now);
  const mail = waitingByProject(db);
  const rows: ProjectToday[] = projects.map((p) => {
    const a = agg.get(p.id) ?? { today: 0, week: 0, month: 0 };
    const l = life.get(p.id);
    const runningMs = timer.status === "running" && timer.projectId === p.id && timer.segmentStartedAt ? now - timer.segmentStartedAt : 0;
    return {
      project: p,
      todayMs: a.today,
      weekMs: a.week,
      monthMs: a.month,
      lifetimeMs: (l?.ms ?? 0) + runningMs,
      lastActivityAt: runningMs ? now : (l?.last ?? null),
      currentTask: currentTasks.get(p.id) ?? null,
      openTaskCount: openCount.get(p.id) ?? 0,
      dev: dev.get(p.id) ?? null,
      emailsWaiting: mail.get(p.id) ?? 0,
    };
  });

  const todayMs = rows.reduce((s, r) => s + r.todayMs, 0);
  const touched = rows.filter((r) => r.todayMs >= MIN).length;
  const sc = computeScore(todayMs, settings.dailyGoalMinutes, touched, rows.length);
  const lastActivityAt = rows.reduce<number | null>((m, r) => (r.lastActivityAt && (!m || r.lastActivityAt > m) ? r.lastActivityAt : m), null);
  const streakDays = computeStreak(db, settings.dailyGoalMinutes, now);

  const recentlyCompleted = (
    db
      .prepare("SELECT t.*, p.name pname, p.color pcolor FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.status = 'done' ORDER BY t.completed_at DESC LIMIT 6")
      .all() as any[]
  ).map((r) => ({ ...toTask(r), projectName: r.pname, color: r.pcolor }));

  const upcoming = upcomingEvents(db, now);

  return {
    now,
    date: dayKey(now),
    goalMinutes: settings.dailyGoalMinutes,
    todayMs,
    score: sc.score,
    scoreBreakdown: { goal: sc.goal, coverage: sc.coverage },
    streakDays,
    projects: rows,
    timer,
    focus: computeFocus(rows, settings.dailyGoalMinutes, todayMs),
    timeline,
    recentlyCompleted,
    insights: settings.notifications.enabled
      ? buildInsights(settings, rows, todayMs, lastActivityAt, timer.status === "running", streakDays, now, upcoming)
      : [],
    upcoming,
    away: getAway(db, now),
    sleepPause: getSleepPause(db),
    agentPending: pendingCount(db),
    devActivity: recentActivity(db),
    email: { connected: hasEmail(db), waiting: waitingOnYou(db), followUps: followUps(db, now) },
  };
}

/** Consecutive days (ending yesterday, plus today if already met) that hit the goal. */
export function computeStreak(db: DB, goalMinutes: number, now: number): number {
  if (goalMinutes <= 0) return 0;
  const from = addDays(startOfDay(now), -366);
  const rows = db.prepare("SELECT started_at s, ended_at e FROM time_entries WHERE started_at >= ?").all(from) as { s: number; e: number | null }[];
  const perDay = new Map<string, number>();
  for (const r of rows) {
    const end = effectiveEnd(r.s, r.e, now);
    // Entries rarely span midnight; attribute by overlap with each day they touch.
    let d = startOfDay(r.s);
    while (d < end) {
      const next = addDays(d, 1);
      perDay.set(dayKey(d), (perDay.get(dayKey(d)) ?? 0) + overlap(r.s, end, d, next));
      d = next;
    }
  }
  const goalMs = goalMinutes * MIN;
  let streak = (perDay.get(dayKey(now)) ?? 0) >= goalMs ? 1 : 0;
  for (let d = addDays(startOfDay(now), -1); (perDay.get(dayKey(d)) ?? 0) >= goalMs; d = addDays(d, -1)) streak++;
  return streak;
}
