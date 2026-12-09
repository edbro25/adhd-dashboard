// Types shared by the API server and the web UI.
// Timestamps are epoch milliseconds (UTC). Day boundaries use the machine's local time zone.

export interface Project {
  id: number;
  name: string;
  color: string; // hex, e.g. "#7c5cff"
  dailyGoalMinutes: number; // this project's share of the day; 0 = no per-project target
  sortOrder: number;
  archived: boolean;
  createdAt: number;
}

export type TaskStatus = "todo" | "doing" | "done";

export interface Task {
  id: number;
  projectId: number;
  title: string;
  status: TaskStatus;
  isCurrent: boolean; // the task shown on the project card
  dueDate: string | null; // YYYY-MM-DD
  createdAt: number;
  completedAt: number | null;
}

export interface TimeEntry {
  id: number;
  projectId: number;
  taskId: number | null;
  startedAt: number;
  endedAt: number | null; // null = timer currently running
  note: string | null;
  source: "timer" | "manual" | "sample";
}

/** Timer state machine: idle → running ⇄ paused → idle (stop). Only one project runs at a time. */
export interface TimerState {
  status: "idle" | "running" | "paused";
  projectId: number | null;
  taskId: number | null;
  entryId: number | null; // open entry when running
  sessionStartedAt: number | null; // when this focus session began (across pauses)
  sessionAccumulatedMs: number; // closed segments in this session
  segmentStartedAt: number | null; // start of the running segment
}

import type { Profile } from "./persona";
export type { Profile } from "./persona";

export interface Settings {
  dailyGoalMinutes: number;
  theme: "dark" | "light" | "system";
  weekStartsOn: 0 | 1; // 0 Sunday, 1 Monday
  idleDetectMinutes: number; // menu bar app asks keep/discard after this much inactivity while tracking; 0 = off
  notifications: {
    enabled: boolean;
    browser: boolean; // use the browser Notification API when allowed
    native: boolean; // macOS notifications from the menu bar app
    idleReminderMinutes: number; // "no progress in N minutes"
    nearGoalMinutes: number; // "you're N minutes from your goal"
    quietHoursStart: string; // "21:00"
    quietHoursEnd: string; // "08:00"
    types: { neglectedProject: boolean; nearGoal: boolean; goalReached: boolean; idle: boolean; openTasks: boolean; meeting: boolean; weeklySummary: boolean; email: boolean };
  };
  /** Your name and the assistant's name, emoji and personality. */
  profile: Profile;
}

export interface ProjectToday {
  project: Project;
  todayMs: number;
  weekMs: number;
  monthMs: number;
  lifetimeMs: number;
  lastActivityAt: number | null;
  currentTask: Task | null;
  openTaskCount: number;
  dev: DevSummary | null; // GitHub activity for this project's linked repos (null when none are linked)
  emailsWaiting: number; // Gmail threads linked to this project that are waiting on you
}

export interface EmailThread {
  id: string;
  account: string; // the connected address this thread belongs to
  subject: string;
  snippet: string | null;
  lastAt: number;
  lastFrom: string | null;
  lastIsMine: boolean;
  messageCount: number;
  unread: boolean;
  important: boolean;
  starred: boolean;
  projectId: number | null;
  projectSource: "auto" | "manual" | null;
  url: string; // opens the thread in Gmail, in the right account
}

export interface DevSummary {
  repos: number;
  commitsWeek: number; // commits on the default branch in the last 7 days
  openPrs: number;
  openIssues: number;
  latest: DevActivity | null;
}

export interface DevActivity {
  id: string;
  kind: "commit" | "pr" | "issue";
  repo: string; // owner/name
  number: number | null;
  title: string;
  url: string | null;
  author: string | null;
  isMine: boolean;
  state: "open" | "closed" | "merged" | null;
  at: number;
  projectId: number | null;
}

export interface GithubRepoLink {
  id: string;
  fullName: string;
  private: boolean;
  pushedAt: number | null;
  url: string | null;
  projectId: number | null;
  projectSource: "auto" | "manual" | null;
}

export interface FocusSuggestion {
  projectId: number;
  minutes: number;
  reason: string;
}

export interface Insight {
  id: string;
  kind: "neglectedProject" | "nearGoal" | "goalReached" | "idle" | "openTasks" | "streak" | "meeting" | "email" | "info";
  level: "info" | "nudge" | "celebrate";
  message: string;
  projectId?: number;
}

export interface DashboardData {
  now: number;
  date: string; // YYYY-MM-DD local
  goalMinutes: number;
  todayMs: number;
  score: number; // 0–100
  scoreBreakdown: { goal: number; coverage: number };
  streakDays: number;
  projects: ProjectToday[];
  timer: TimerState;
  focus: FocusSuggestion | null;
  timeline: (TimeEntry & { projectName: string; color: string })[];
  recentlyCompleted: (Task & { projectName: string; color: string })[];
  insights: Insight[];
  upcoming: CalendarEvent[]; // ongoing + next events through tomorrow (empty when no calendar is connected)
  devActivity: DevActivity[]; // recent GitHub activity across linked repos (empty when not connected)
  email: { connected: boolean; waiting: EmailThread[]; followUps: EmailThread[] };
  away: AwayPeriod | null; // pending idle period to keep or discard
  sleepPause: SleepPause | null; // the timer was paused because the Mac slept or shut down
  agentPending: number; // delegated actions waiting for approval
}

/** A running timer paused automatically when the Mac slept, shut down or quit: shown as a Resume nudge. */
export interface SleepPause {
  projectId: number;
  projectName: string;
  pausedAt: number; // last moment the Mac was awake
}

export interface AwayPeriod {
  from: number;
  to: number;
  trackedMs: number; // tracked time inside the period, i.e. what "discard" would remove
  projectId: number | null; // project that was being tracked
}

export interface CalendarEvent {
  id: string;
  integrationId: string;
  calendarId: string;
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  location: string | null;
  htmlLink: string | null;
  projectId: number | null;
  projectSource: "auto" | "manual" | null;
}

export interface IntegrationInfo {
  id: string;
  name: string;
  description: string;
  category: string;
  phase: number;
  scopes: { id: string; description: string; write?: boolean }[];
  missingEnv: string[];
  available: boolean;
  status: "disconnected" | "connecting" | "connected" | "error";
  lastSyncAt: number | null;
  lastError: string | null;
  account: string | null; // first connected account's email (summary)
  accounts?: IntegrationAccount[]; // every connected account (multi-account integrations)
  ai?: { sources: AiSources; keySource: "saved" | "env" | null; spendThisMonthUsd: number }; // AI assistant only
}

export interface IntegrationAccount {
  id: string; // stable key, e.g. the Google account email or GitHub login
  email: string; // display name: email for Google, @login for GitHub
  error: string | null; // last sync problem for this account, if any
  needsReconnect?: boolean; // true only when access expired/was revoked (temporary errors don't need the user)
  repos?: GithubRepoLink[]; // GitHub: repositories this account can see
  threads?: number; // Gmail: threads synced from the last 14 days
  canWrite?: boolean; // Gmail: may create drafts; Calendar: may add events (opt-in, for agent delegation)
  calendars?: { id: string; name: string; color: string | null; selected: boolean; duplicateOf?: string }[];
}

export interface AnalyticsDay {
  date: string; // YYYY-MM-DD
  totalMs: number;
  byProject: Record<number, number>;
  tasksCompleted: number;
  sessions: number;
  longestSessionMs: number;
}

export interface AnalyticsData {
  from: string;
  to: string;
  goalMinutes: number;
  projects: Project[];
  days: AnalyticsDay[];
  totals: {
    totalMs: number;
    byProject: Record<number, number>;
    tasksCompleted: number;
    sessions: number;
    activeDays: number;
    goalDays: number; // days where total >= goal
    avgDailyMs: number; // over all days in range
    longestSessionMs: number;
  };
}

// ---------- AI assistant ----------
export interface AiSources {
  tasks: boolean; // task titles
  calendar: boolean; // event titles
  email: boolean; // email subjects + sender names (never bodies)
  github: boolean; // commit / PR / issue titles
}

export interface BriefingBlock {
  projectId: number;
  project: string;
  minutes: number;
  firstStep: string;
  why: string;
  startAfter: string | null; // "HH:MM" local, when it should wait for something (e.g. after a meeting)
}

export interface Briefing {
  greeting: string;
  summary: string;
  blocks: BriefingBlock[];
  headsUp: string[];
}

export interface ProjectCheckIn {
  status: string;
  nextAction: string;
  blockers: string[];
  suggestedMinutes: number;
}

export interface AiRun<T> {
  id: number;
  day: string;
  content: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: number;
}

// ---------- Agent delegation ----------
export type AgentActionKind = "task_create" | "task_update" | "gmail_draft" | "github_issue" | "github_comment" | "calendar_block";

export interface AgentAction {
  id: number;
  runId: number;
  kind: AgentActionKind;
  payload: Record<string, unknown>;
  status: "pending" | "done" | "rejected" | "failed";
  result: { url?: string; note?: string } | null;
  error: string | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface AgentRun {
  id: number;
  prompt: string;
  status: "running" | "done" | "failed";
  summary: string | null;
  error: string | null;
  costUsd: number;
  createdAt: number;
  finishedAt: number | null;
  steps: { tool: string; input: Record<string, unknown>; ok: boolean }[];
  actions: AgentAction[];
}
