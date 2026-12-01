import type { DB } from "./db";
import type { Project, Settings, Task, TaskStatus, TimeEntry, TimerState } from "../shared/types";
import { DEFAULT_PROFILE, isValidAvatar, normalizeProfile } from "../shared/persona";

// ---------- row mapping ----------
type Row = Record<string, any>;
export const toProject = (r: Row): Project => ({
  id: r.id,
  name: r.name,
  color: r.color,
  dailyGoalMinutes: r.daily_goal_minutes,
  sortOrder: r.sort_order,
  archived: !!r.archived,
  createdAt: r.created_at,
});
export const toTask = (r: Row): Task => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  status: r.status,
  isCurrent: !!r.is_current,
  dueDate: r.due_date,
  createdAt: r.created_at,
  completedAt: r.completed_at,
});
export const toEntry = (r: Row): TimeEntry => ({
  id: r.id,
  projectId: r.project_id,
  taskId: r.task_id,
  startedAt: r.started_at,
  endedAt: r.ended_at,
  note: r.note,
  source: r.source,
});
export const toTimer = (r: Row): TimerState => ({
  status: r.status,
  projectId: r.project_id,
  taskId: r.task_id,
  entryId: r.entry_id,
  sessionStartedAt: r.session_started_at,
  sessionAccumulatedMs: r.session_accumulated_ms,
  segmentStartedAt: r.segment_started_at,
});

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------- settings ----------
export const DEFAULT_SETTINGS: Settings = {
  dailyGoalMinutes: 180,
  theme: "dark",
  weekStartsOn: 1,
  idleDetectMinutes: 10,
  notifications: {
    enabled: true,
    browser: false,
    native: true,
    idleReminderMinutes: 120,
    nearGoalMinutes: 30,
    quietHoursStart: "21:00",
    quietHoursEnd: "08:00",
    types: { neglectedProject: true, nearGoal: true, goalReached: true, idle: true, openTasks: true, meeting: true, weeklySummary: true, email: true },
  },
  profile: DEFAULT_PROFILE,
};

export function getSettings(db: DB): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  // Only user-facing keys; the table also holds internal bookkeeping (e.g. last weekly summary sent).
  const stored = Object.fromEntries(rows.filter((r) => r.key in DEFAULT_SETTINGS).map((r) => [r.key, JSON.parse(r.value)]));
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    notifications: {
      ...DEFAULT_SETTINGS.notifications,
      ...(stored.notifications ?? {}),
      types: { ...DEFAULT_SETTINGS.notifications.types, ...(stored.notifications?.types ?? {}) },
    },
    profile: normalizeProfile(stored.profile ?? {}),
  };
}

export function updateSettings(db: DB, patch: Partial<Settings>): Settings {
  const allowed: (keyof Settings)[] = ["dailyGoalMinutes", "theme", "weekStartsOn", "idleDetectMinutes", "notifications", "profile"];
  const merged = { ...getSettings(db), ...patch };
  if (patch.notifications) merged.notifications = { ...getSettings(db).notifications, ...patch.notifications };
  if (patch.profile) {
    const a = (patch.profile as { assistantAvatar?: unknown }).assistantAvatar;
    if (a !== undefined && a !== "" && !(typeof a === "string" && isValidAvatar(a)))
      throw new HttpError(400, "The avatar must be a PNG, JPEG or WebP image under 200 KB.");
    merged.profile = normalizeProfile(patch.profile, getSettings(db).profile);
  }
  if (!(merged.dailyGoalMinutes >= 0 && merged.dailyGoalMinutes <= 24 * 60)) throw new HttpError(400, "dailyGoalMinutes must be 0–1440");
  if (!(Number.isInteger(merged.idleDetectMinutes) && merged.idleDetectMinutes >= 0 && merged.idleDetectMinutes <= 240))
    throw new HttpError(400, "idleDetectMinutes must be a whole number from 0 to 240");
  const up = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db.transaction(() => {
    for (const k of allowed) if (k in patch) up.run(k, JSON.stringify(merged[k]));
  })();
  return getSettings(db);
}

// ---------- projects ----------
export function listProjects(db: DB, includeArchived = false): Project[] {
  const sql = `SELECT * FROM projects ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY archived, sort_order, id`;
  return (db.prepare(sql).all() as Row[]).map(toProject);
}
export function getProject(db: DB, id: number): Project {
  const r = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new HttpError(404, "Project not found");
  return toProject(r);
}

const HEX = /^#[0-9a-fA-F]{6}$/;
function validateProject(p: Partial<Project>) {
  if (p.name !== undefined && !String(p.name).trim()) throw new HttpError(400, "Name is required");
  if (p.color !== undefined && !HEX.test(p.color)) throw new HttpError(400, "Color must be a hex value like #7c5cff");
  if (p.dailyGoalMinutes !== undefined && !(p.dailyGoalMinutes >= 0 && p.dailyGoalMinutes <= 1440))
    throw new HttpError(400, "Daily goal must be 0–1440 minutes");
}

export function createProject(db: DB, input: Partial<Project>): Project {
  validateProject(input);
  if (!input.name?.trim()) throw new HttpError(400, "Name is required");
  const max = (db.prepare("SELECT COALESCE(MAX(sort_order), -1) m FROM projects").get() as { m: number }).m;
  const info = db
    .prepare("INSERT INTO projects (name, color, daily_goal_minutes, sort_order, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.name.trim(), input.color ?? "#7c5cff", input.dailyGoalMinutes ?? 0, max + 1, Date.now());
  return getProject(db, Number(info.lastInsertRowid));
}

export function updateProject(db: DB, id: number, patch: Partial<Project>): Project {
  validateProject(patch);
  const cur = getProject(db, id);
  const next = { ...cur, ...patch, name: (patch.name ?? cur.name).trim() };
  db.prepare("UPDATE projects SET name=?, color=?, daily_goal_minutes=?, sort_order=?, archived=? WHERE id=?").run(
    next.name,
    next.color,
    next.dailyGoalMinutes,
    next.sortOrder,
    next.archived ? 1 : 0,
    id,
  );
  return getProject(db, id);
}

export function reorderProjects(db: DB, ids: number[]) {
  const st = db.prepare("UPDATE projects SET sort_order = ? WHERE id = ?");
  db.transaction(() => ids.forEach((id, i) => st.run(i, id)))();
}

export function deleteProject(db: DB, id: number) {
  getProject(db, id);
  db.prepare("DELETE FROM projects WHERE id = ?").run(id);
}

// ---------- tasks ----------
export function listTasks(db: DB, filter: { projectId?: number; status?: TaskStatus | "open" } = {}): Task[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.projectId) (where.push("project_id = ?"), args.push(filter.projectId));
  if (filter.status === "open") where.push("status != 'done'");
  else if (filter.status) (where.push("status = ?"), args.push(filter.status));
  const sql = `SELECT * FROM tasks ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY status = 'done', is_current DESC, COALESCE(completed_at, 0) DESC, created_at DESC`;
  return (db.prepare(sql).all(...args) as Row[]).map(toTask);
}
export function getTask(db: DB, id: number): Task {
  const r = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new HttpError(404, "Task not found");
  return toTask(r);
}

export function createTask(db: DB, input: Partial<Task>): Task {
  if (!input.title?.trim()) throw new HttpError(400, "Title is required");
  if (!input.projectId) throw new HttpError(400, "projectId is required");
  getProject(db, input.projectId);
  const hasCurrent = db.prepare("SELECT 1 FROM tasks WHERE project_id = ? AND is_current = 1").get(input.projectId);
  const info = db
    .prepare("INSERT INTO tasks (project_id, title, status, is_current, due_date, created_at) VALUES (?, ?, 'todo', ?, ?, ?)")
    .run(input.projectId, input.title.trim(), hasCurrent && !input.isCurrent ? 0 : 1, input.dueDate ?? null, Date.now());
  const id = Number(info.lastInsertRowid);
  if (input.isCurrent) setCurrentTask(db, id);
  return getTask(db, id);
}

export function setCurrentTask(db: DB, id: number) {
  const t = getTask(db, id);
  db.transaction(() => {
    db.prepare("UPDATE tasks SET is_current = 0 WHERE project_id = ?").run(t.projectId);
    db.prepare("UPDATE tasks SET is_current = 1 WHERE id = ?").run(id);
  })();
}

export function updateTask(db: DB, id: number, patch: Partial<Task>): Task {
  const cur = getTask(db, id);
  if (patch.title !== undefined && !patch.title.trim()) throw new HttpError(400, "Title is required");
  if (patch.status && !["todo", "doing", "done"].includes(patch.status)) throw new HttpError(400, "Invalid status");
  const status = patch.status ?? cur.status;
  const completedAt = status === "done" ? (cur.completedAt ?? Date.now()) : null;
  db.transaction(() => {
    db.prepare("UPDATE tasks SET title=?, status=?, due_date=?, project_id=?, completed_at=? WHERE id=?").run(
      (patch.title ?? cur.title).trim(),
      status,
      patch.dueDate !== undefined ? patch.dueDate : cur.dueDate,
      patch.projectId ?? cur.projectId,
      completedAt,
      id,
    );
    if (patch.isCurrent) setCurrentTask(db, id);
    // Finishing the current task promotes the next open one so the card never goes blank.
    if (status === "done" && cur.isCurrent) {
      db.prepare("UPDATE tasks SET is_current = 0 WHERE id = ?").run(id);
      const next = db
        .prepare("SELECT id FROM tasks WHERE project_id = ? AND status != 'done' ORDER BY status = 'doing' DESC, created_at LIMIT 1")
        .get(cur.projectId) as { id: number } | undefined;
      if (next) db.prepare("UPDATE tasks SET is_current = 1 WHERE id = ?").run(next.id);
    }
  })();
  return getTask(db, id);
}

export function deleteTask(db: DB, id: number) {
  getTask(db, id);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

// ---------- entries ----------
export function listEntries(db: DB, from: number, to: number): TimeEntry[] {
  // Any entry overlapping [from, to). Open entries overlap everything after their start.
  return (
    db
      .prepare("SELECT * FROM time_entries WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at")
      .all(to, from) as Row[]
  ).map(toEntry);
}

export function createManualEntry(db: DB, input: { projectId: number; startedAt: number; endedAt: number; note?: string; taskId?: number | null }) {
  getProject(db, input.projectId);
  if (!(input.endedAt > input.startedAt)) throw new HttpError(400, "End must be after start");
  if (input.endedAt > Date.now() + 60_000) throw new HttpError(400, "Can't log time in the future");
  const info = db
    .prepare("INSERT INTO time_entries (project_id, task_id, started_at, ended_at, note, source) VALUES (?, ?, ?, ?, ?, 'manual')")
    .run(input.projectId, input.taskId ?? null, input.startedAt, input.endedAt, input.note ?? null);
  return toEntry(db.prepare("SELECT * FROM time_entries WHERE id = ?").get(info.lastInsertRowid) as Row);
}

export function deleteEntry(db: DB, id: number) {
  const timer = getTimer(db);
  if (timer.entryId === id) throw new HttpError(409, "Stop the timer before deleting its running entry");
  db.prepare("DELETE FROM time_entries WHERE id = ?").run(id);
}

export function getTimer(db: DB): TimerState {
  return toTimer(db.prepare("SELECT * FROM timer_state WHERE id = 1").get() as Row);
}

// ---------- internal key/value bookkeeping (not user settings) ----------
export function getMeta(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(`meta:${key}`) as { value: string } | undefined;
  return r ? JSON.parse(r.value) : null;
}
export function setMeta(db: DB, key: string, value: string) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`meta:${key}`, JSON.stringify(value));
}
