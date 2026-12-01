// Email threads the dashboard reads. Filled by integrations/gmail.ts.
// The rules are deliberately simple and visible to the user:
//   Waiting on you: someone else wrote last, it's in your inbox, not an automated sender,
//                   and it's linked to a project, starred, or marked Important by Gmail.
//   Follow up:      you wrote last, someone else is on the thread, and nobody replied for FOLLOW_UP_DAYS.
// "Done" hides a thread until a newer message arrives.
import type { DB } from "./db";
import { HttpError } from "./repo";
import { DAY_MS } from "./time";
import type { EmailThread } from "../shared/types";

export const FOLLOW_UP_DAYS = 3;
type Row = Record<string, any>;

const visible = "(t.dismissed_at IS NULL OR t.last_at > t.dismissed_at)";
const WAITING = `t.last_is_mine = 0 AND t.in_inbox = 1 AND t.automated = 0 AND (t.project_id IS NOT NULL OR t.starred = 1 OR t.important = 1) AND ${visible}`;
const FOLLOW_UP = `t.last_is_mine = 1 AND t.has_others = 1 AND t.last_at <= ? AND ${visible}`;

export const toThread = (r: Row): EmailThread => ({
  id: r.id,
  account: r.email,
  subject: r.subject,
  snippet: r.snippet,
  lastAt: r.last_at,
  lastFrom: r.last_from,
  lastIsMine: !!r.last_is_mine,
  messageCount: r.message_count,
  unread: !!r.unread,
  important: !!r.important,
  starred: !!r.starred,
  projectId: r.project_id,
  projectSource: r.project_source,
  url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(r.email)}#all/${r.thread_id}`,
});

// The account's email is kept in the integration config; join it in via a small lookup table built per query.
function withEmail(db: DB, rows: Row[]): EmailThread[] {
  const cfg = db.prepare("SELECT config FROM integrations WHERE id = 'gmail'").get() as { config: string } | undefined;
  const emails = new Map<string, string>((cfg ? (JSON.parse(cfg.config).accounts ?? []) : []).map((a: { id: string; email: string }) => [a.id, a.email]));
  return rows.map((r) => toThread({ ...r, email: emails.get(r.account_id) ?? r.account_id }));
}

export function waitingOnYou(db: DB, limit = 8): EmailThread[] {
  return withEmail(db, db.prepare(`SELECT t.* FROM email_threads t WHERE ${WAITING} ORDER BY t.project_id IS NULL, t.last_at DESC LIMIT ?`).all(limit) as Row[]);
}

export function followUps(db: DB, now: number, limit = 6): EmailThread[] {
  return withEmail(db, db.prepare(`SELECT t.* FROM email_threads t WHERE ${FOLLOW_UP} ORDER BY t.project_id IS NULL, t.last_at ASC LIMIT ?`).all(now - FOLLOW_UP_DAYS * DAY_MS, limit) as Row[]);
}

export function waitingByProject(db: DB): Map<number, number> {
  const rows = db.prepare(`SELECT t.project_id pid, COUNT(*) n FROM email_threads t WHERE t.project_id IS NOT NULL AND ${WAITING} GROUP BY t.project_id`).all() as { pid: number; n: number }[];
  return new Map(rows.map((r) => [r.pid, r.n]));
}

export function hasEmail(db: DB): boolean {
  return !!db.prepare("SELECT 1 FROM integrations WHERE id = 'gmail' AND enabled = 1").get();
}

export function updateThread(db: DB, id: string, patch: { projectId?: number | null; done?: boolean }, now = Date.now()) {
  const r = db.prepare("SELECT id FROM email_threads WHERE id = ?").get(id);
  if (!r) throw new HttpError(404, "Email thread not found");
  if (patch.projectId !== undefined) {
    if (patch.projectId !== null && !db.prepare("SELECT 1 FROM projects WHERE id = ?").get(patch.projectId)) throw new HttpError(400, "Unknown project");
    db.prepare("UPDATE email_threads SET project_id = ?, project_source = 'manual' WHERE id = ?").run(patch.projectId, id);
  }
  if (patch.done !== undefined) db.prepare("UPDATE email_threads SET dismissed_at = ? WHERE id = ?").run(patch.done ? now : null, id);
}
