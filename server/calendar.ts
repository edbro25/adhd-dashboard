import type { DB } from "./db";
import { HttpError, listProjects } from "./repo";
import { addDays, parseDayKey, startOfDay } from "./time";
import type { CalendarEvent, Project } from "../shared/types";

type Row = Record<string, any>;
export const toEvent = (r: Row): CalendarEvent => ({
  id: r.id,
  integrationId: r.integration_id,
  calendarId: r.calendar_id,
  title: r.title,
  startAt: r.start_at,
  endAt: r.end_at,
  allDay: !!r.all_day,
  location: r.location,
  htmlLink: r.html_link,
  projectId: r.project_id,
  projectSource: r.project_source,
});

/**
 * Auto-link an event to a project when the project's name appears in the title as a whole word
 * ("SPAT standup" → SPAT). Longest names win, so "Wonder Create" beats a project called "Wonder".
 */
export function matchProject(title: string, projects: Pick<Project, "id" | "name">[]): number | null {
  const t = ` ${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const sorted = [...projects].sort((a, b) => b.name.length - a.name.length);
  for (const p of sorted) {
    const n = p.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (n && t.includes(` ${n} `)) return p.id;
  }
  return null;
}

export interface IncomingEvent {
  id: string;
  integrationId: string;
  calendarId: string;
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  location: string | null;
  htmlLink: string | null;
}

/**
 * Replace the integration's events inside [from, to) with `events`.
 * Manual project links survive re-syncs; auto links are recomputed (so renaming a project re-matches).
 */
/**
 * @param fetchedCalendarIds calendars fetched successfully in this sync: unseen events inside the window are deleted.
 * @param retainCalendarIds  calendars to keep (fetched + ones whose account failed this time). Anything else is removed.
 */
export function replaceEvents(
  db: DB, integrationId: string, fetchedCalendarIds: string[], retainCalendarIds: string[],
  from: number, to: number, events: IncomingEvent[], now: number,
) {
  const projects = listProjects(db);
  const upsert = db.prepare(`
    INSERT INTO calendar_events (id, integration_id, calendar_id, title, start_at, end_at, all_day, location, html_link, project_id, project_source, synced_at)
    VALUES (@id, @integrationId, @calendarId, @title, @startAt, @endAt, @allDay, @location, @htmlLink, @projectId, @projectSource, @now)
    ON CONFLICT(id) DO UPDATE SET
      calendar_id = excluded.calendar_id, title = excluded.title, start_at = excluded.start_at, end_at = excluded.end_at,
      all_day = excluded.all_day, location = excluded.location, html_link = excluded.html_link, synced_at = excluded.synced_at,
      project_id = CASE WHEN calendar_events.project_source = 'manual' THEN calendar_events.project_id ELSE excluded.project_id END,
      project_source = CASE WHEN calendar_events.project_source = 'manual' THEN 'manual' ELSE excluded.project_source END
  `);
  db.transaction(() => {
    for (const e of events) {
      const pid = matchProject(e.title, projects);
      upsert.run({ ...e, allDay: e.allDay ? 1 : 0, projectId: pid, projectSource: pid ? "auto" : null, now });
    }
    // Anything in the window we didn't just receive was deleted upstream, or its calendar was deselected.
    const seen = new Set(events.map((e) => e.id));
    const fetched = new Set(fetchedCalendarIds);
    const keepCalendars = new Set(retainCalendarIds);
    const del = db.prepare("DELETE FROM calendar_events WHERE id = ?");
    const existing = db.prepare("SELECT id, calendar_id, start_at, end_at FROM calendar_events WHERE integration_id = ?").all(integrationId) as Row[];
    for (const r of existing) {
      const inWindow = r.start_at < to && r.end_at > from;
      if (!keepCalendars.has(r.calendar_id) || (inWindow && fetched.has(r.calendar_id) && !seen.has(r.id))) del.run(r.id);
    }
  })();
}

export function clearEvents(db: DB, integrationId: string) {
  db.prepare("DELETE FROM calendar_events WHERE integration_id = ?").run(integrationId);
}

export function listEvents(db: DB, fromKey: string, toKey: string): CalendarEvent[] {
  const from = parseDayKey(fromKey);
  const to = addDays(parseDayKey(toKey), 1);
  return (db.prepare("SELECT * FROM calendar_events WHERE start_at < ? AND end_at > ? ORDER BY start_at, title").all(to, from) as Row[]).map(toEvent);
}

/** Ongoing and upcoming events from now through the end of tomorrow. */
export function upcomingEvents(db: DB, now: number, limit = 6): CalendarEvent[] {
  const end = addDays(startOfDay(now), 2);
  return (
    db.prepare("SELECT * FROM calendar_events WHERE end_at > ? AND start_at < ? ORDER BY all_day DESC, start_at LIMIT ?").all(now, end, limit) as Row[]
  ).map(toEvent);
}

/** Link (or deliberately unlink with null) an event to a project. Manual links win over auto-matching. */
export function linkEvent(db: DB, id: string, projectId: number | null): CalendarEvent {
  const r = db.prepare("SELECT * FROM calendar_events WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new HttpError(404, "Event not found");
  if (projectId !== null && !db.prepare("SELECT 1 FROM projects WHERE id = ?").get(projectId)) throw new HttpError(400, "Unknown project");
  db.prepare("UPDATE calendar_events SET project_id = ?, project_source = 'manual' WHERE id = ?").run(projectId, id);
  return toEvent(db.prepare("SELECT * FROM calendar_events WHERE id = ?").get(id) as Row);
}
