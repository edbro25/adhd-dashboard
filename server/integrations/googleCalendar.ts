// Google Calendar integration: read-only, any number of Google accounts.
// Shows upcoming meetings, links events to projects, and lets the dashboard compare scheduled time with tracked time.
//
// Stored config (integrations.config, never sent to the browser):
//   { accounts: [{ id, email, tokens, calendars, error }] }
// Synced events use calendar_id = "<accountId>|<googleCalendarId>" so accounts never collide.
import { clearEvents, replaceEvents, type IncomingEvent } from "../calendar";
import { addDays, startOfDay } from "../time";
import { exchangeCode, googleAccountUsedElsewhere, OAuthError, refreshTokens, revoke, startAuth, takePending, type GoogleTokens } from "./googleOAuth";
import type { Integration, IntegrationContext } from "./types";
import type { IntegrationAccount } from "../../shared/types";

const ID = "google-calendar";
const API = "https://www.googleapis.com/calendar/v3";
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly"];
// Only requested when the user clicks "Allow adding events" (agent delegation): create/edit events, nothing else.
const EVENTS = "https://www.googleapis.com/auth/calendar.events";
const PAST_DAYS = 30;
const FUTURE_DAYS = 30;

interface CalendarInfo {
  id: string;
  name: string;
  color: string | null;
  selected: boolean;
}
interface Account {
  id: string; // lower-cased email
  email: string;
  tokens: GoogleTokens;
  calendars: CalendarInfo[];
  error: string | null;
  needsReconnect?: boolean;
}
interface Config {
  accounts?: Account[];
  // legacy single-account shape (before multi-account support)
  tokens?: GoogleTokens;
  account?: string | null;
  calendars?: CalendarInfo[];
}

const calKey = (accountId: string, calendarId: string) => `${accountId}|${calendarId}`;
/** "primary" is an alias that means a different calendar in every account; the account's email is its real id. */
const identity = (acct: { email: string }, calendarId: string) => (calendarId === "primary" ? acct.email.toLowerCase() : calendarId.toLowerCase());

/** Read accounts, upgrading the old single-account config in place (keeps event links). */
function accounts(ctx: IntegrationContext): Account[] {
  const cfg = ctx.getConfig<Config>();
  if (cfg.accounts) return cfg.accounts;
  if (!cfg.tokens) return [];
  const email = cfg.account ?? "google-account";
  const acct: Account = { id: email.toLowerCase(), email, tokens: cfg.tokens, calendars: cfg.calendars ?? [], error: null };
  const prefix = `${ID}:`;
  ctx.db
    .prepare(
      `UPDATE calendar_events SET calendar_id = ? || '|' || calendar_id, id = ? || ? || '|' || substr(id, ?)
       WHERE integration_id = ? AND instr(calendar_id, '|') = 0`,
    )
    .run(acct.id, prefix, acct.id, prefix.length + 1, ID);
  ctx.replaceConfig({ accounts: [acct] });
  return [acct];
}

function save(ctx: IntegrationContext, list: Account[]) {
  ctx.replaceConfig({ accounts: list });
  ctx.setStatus(list.length ? "connected" : "disconnected", list.find((a) => a.error)?.error ?? null);
}

function creds(ctx: IntegrationContext) {
  const clientId = ctx.env.GOOGLE_CLIENT_ID;
  const clientSecret = ctx.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new OAuthError("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first (see docs/GOOGLE_CALENDAR.md).", "missing_env");
  return { clientId, clientSecret };
}

/** A valid access token for one account, refreshing it when it's about to expire. Mutates `acct.tokens`. */
async function accessToken(ctx: IntegrationContext, acct: Account): Promise<string> {
  if (acct.tokens.expiresAt - 60_000 > ctx.now()) return acct.tokens.accessToken;
  if (!acct.tokens.refreshToken) throw new OAuthError(`Google access for ${acct.email} expired. Reconnect it.`, "invalid_grant");
  try {
    acct.tokens = await refreshTokens(ctx.fetch, { refreshToken: acct.tokens.refreshToken, ...creds(ctx), now: ctx.now() });
    return acct.tokens.accessToken;
  } catch (e) {
    if (e instanceof OAuthError && e.code === "invalid_grant")
      throw new OAuthError(
        `Google access for ${acct.email} expired or was revoked. Reconnect it. (Apps in Google's “Testing” mode must reconnect every 7 days.)`,
        "invalid_grant",
      );
    throw e;
  }
}

async function get<T>(ctx: IntegrationContext, acct: Account, path: string, params: Record<string, string> = {}, retried = false): Promise<T> {
  const token = await accessToken(ctx, acct);
  const res = await ctx.fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}` } });
  const json = (await res.json().catch(() => ({}))) as any;
  if (res.status === 401) {
    // The access token was rejected early (e.g. revoked). Get a fresh one once; if Google refuses, the user must reconnect.
    if (retried) throw new OAuthError(`Google no longer accepts access for ${acct.email}. Reconnect it.`, "invalid_grant");
    acct.tokens = { ...acct.tokens, expiresAt: 0 };
    return get<T>(ctx, acct, path, params, true);
  }
  if (!res.ok) throw new Error(json?.error?.message ?? `Google Calendar API error (${res.status})`);
  return json as T;
}

/** Google dates: {dateTime} for timed events, {date: "YYYY-MM-DD"} (local midnight, end exclusive) for all-day ones. */
function parseWhen(w: { dateTime?: string; date?: string } | undefined): { t: number; allDay: boolean } | null {
  if (w?.dateTime) return { t: Date.parse(w.dateTime), allDay: false };
  if (w?.date) {
    const [y, m, d] = w.date.split("-").map(Number);
    return { t: new Date(y, m - 1, d).getTime(), allDay: true };
  }
  return null;
}

async function listCalendars(ctx: IntegrationContext, acct: Account): Promise<CalendarInfo[]> {
  const prev = new Map(acct.calendars.map((c) => [c.id, c.selected]));
  const out: CalendarInfo[] = [];
  let pageToken: string | undefined;
  do {
    const page = await get<{ items?: any[]; nextPageToken?: string }>(ctx, acct, "/users/me/calendarList", { minAccessRole: "reader", ...(pageToken ? { pageToken } : {}) });
    for (const c of page.items ?? [])
      out.push({
        id: c.id,
        name: c.summaryOverride ?? c.summary ?? c.id,
        color: c.backgroundColor ?? null,
        // Keep the user's choice; for new calendars default to what's shown in Google Calendar (primary always on).
        selected: prev.get(c.id) ?? (c.primary === true || c.selected === true),
      });
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out.sort((a, b) => Number(b.selected) - Number(a.selected) || a.name.localeCompare(b.name));
}

async function listCalendarEvents(ctx: IntegrationContext, acct: Account, calendarId: string, from: number, to: number): Promise<IncomingEvent[]> {
  const out: IncomingEvent[] = [];
  const key = calKey(acct.id, calendarId);
  let pageToken: string | undefined;
  do {
    const page = await get<{ items?: any[]; nextPageToken?: string }>(ctx, acct, `/calendars/${encodeURIComponent(calendarId)}/events`, {
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      singleEvents: "true", // expand recurring events
      orderBy: "startTime",
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    });
    for (const e of page.items ?? []) {
      if (e.status === "cancelled") continue;
      if (e.attendees?.some((a: any) => a.self && a.responseStatus === "declined")) continue; // declined
      const s = parseWhen(e.start);
      const en = parseWhen(e.end);
      if (!s || !en || !(en.t > s.t)) continue;
      out.push({
        id: `${ID}:${key}:${e.id}`,
        integrationId: ID,
        calendarId: key,
        title: e.summary?.trim() || "(No title)",
        startAt: s.t,
        endAt: en.t,
        allDay: s.allDay,
        location: e.location ?? null,
        htmlLink: e.htmlLink ?? null,
      });
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

export const googleCalendar: Integration = {
  id: ID,
  name: "Google Calendar",
  category: "calendar",
  phase: 3,
  available: true,
  description: "See upcoming meetings from one or more Google accounts, link events to projects, and compare scheduled time with what you actually tracked.",
  scopes: [
    { id: "calendar.readonly", description: "Read your calendars and events" },
    { id: "email", description: "See each Google account's email address, to tell accounts apart" },
  ],
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],

  async connect(ctx, opts) {
    const { clientId } = creds(ctx);
    if (!accounts(ctx).length) ctx.setStatus("connecting");
    const scopes = opts?.upgrade === "events" ? [...SCOPES, EVENTS] : SCOPES;
    return { authUrl: startAuth({ integrationId: ID, clientId, redirectUri: ctx.redirectUri, scopes, now: ctx.now(), loginHint: opts?.account }).authUrl };
  },

  async handleCallback(ctx, params) {
    const list = accounts(ctx);
    if (params.get("error")) {
      if (!list.length) ctx.setStatus("disconnected");
      throw new OAuthError(params.get("error") === "access_denied" ? "You cancelled the Google sign-in." : `Google returned an error: ${params.get("error")}`, "denied");
    }
    const verifier = takePending(params.get("state"), ID, ctx.now());
    const code = params.get("code");
    if (!code) throw new OAuthError("Google didn't return an authorization code.", "no_code");
    const t = await exchangeCode(ctx.fetch, { code, verifier, ...creds(ctx), redirectUri: ctx.redirectUri, now: ctx.now() });
    if (!t.scope.includes("calendar.readonly"))
      throw new OAuthError("Calendar access wasn't granted. Connect again and tick the calendar permission.", "scope");
    const { email, ...tokens } = t;
    const address = email ?? `google-account-${list.length + 1}`;
    const id = address.toLowerCase();
    const existing = list.find((a) => a.id === id);
    if (existing) {
      // Reconnecting an account: fresh tokens, keep its calendar choices and event links.
      existing.tokens = { ...tokens, refreshToken: tokens.refreshToken ?? existing.tokens.refreshToken };
      existing.error = null;
      existing.needsReconnect = false;
    } else {
      list.push({ id, email: address, tokens, calendars: [], error: null });
    }
    save(ctx, list);
  },

  async disconnect(ctx, opts) {
    const list = accounts(ctx);
    const gone = opts?.account ? list.filter((a) => a.id === opts.account) : list;
    if (opts?.account && !gone.length) throw new OAuthError("That account isn't connected.", "bad_request");
    for (const a of gone) {
      const token = a.tokens.refreshToken ?? a.tokens.accessToken;
      if (token && !googleAccountUsedElsewhere(ctx.db, a.id, ID)) await revoke(ctx.fetch, token);
      ctx.db.prepare("DELETE FROM calendar_events WHERE integration_id = ? AND calendar_id LIKE ? ESCAPE '\\'").run(ID, `${a.id.replace(/[\\%_]/g, "\\$&")}|%`);
    }
    const rest = list.filter((a) => !gone.includes(a));
    if (!rest.length) clearEvents(ctx.db, ID);
    save(ctx, rest);
  },

  async sync(ctx) {
    const list = accounts(ctx);
    if (!list.length) throw new OAuthError("Google Calendar isn't connected.", "not_connected");
    const now = ctx.now();
    const from = addDays(startOfDay(now), -PAST_DAYS);
    const to = addDays(startOfDay(now), FUTURE_DAYS + 1);
    const events: IncomingEvent[] = [];
    const fetched: string[] = [];
    const retain: string[] = [];
    const taken = new Set<string>(); // a calendar shared into two accounts is synced once (first account wins)
    const expired = new Set<string>();

    for (const acct of list) {
      try {
        acct.calendars = await listCalendars(ctx, acct);
        for (const c of acct.calendars.filter((c) => c.selected)) {
          if (taken.has(identity(acct, c.id))) continue;
          taken.add(identity(acct, c.id));
          events.push(...(await listCalendarEvents(ctx, acct, c.id, from, to)));
          fetched.push(calKey(acct.id, c.id));
          retain.push(calKey(acct.id, c.id));
        }
        acct.error = null;
        acct.needsReconnect = false;
      } catch (e) {
        // One account failing (e.g. expired access) must not hide the others' events: keep what we had.
        acct.error = (e as Error).message;
        acct.needsReconnect = (e as { code?: string }).code === "invalid_grant";
        if (acct.needsReconnect) expired.add(acct.id);
        retain.push(...acct.calendars.filter((c) => c.selected).map((c) => calKey(acct.id, c.id)));
      }
    }
    replaceEvents(ctx.db, ID, fetched, retain, from, to, events, now);
    save(ctx, list);
    if (list.every((a) => a.error)) {
      // Only "every account's access expired" needs the user; anything else (offline, Google hiccup) retries next tick.
      const message = list.length === 1 ? list[0].error! : `None of your Google accounts could sync. ${list[0].error}`;
      throw new OAuthError(message, list.every((a) => expired.has(a.id)) ? "invalid_grant" : "sync_failed");
    }
    return { items: events.length };
  },

  describe(ctx) {
    const list = accounts(ctx);
    const owner = new Map<string, string>();
    const out: IntegrationAccount[] = list.map((a) => ({
      id: a.id,
      email: a.email,
      error: a.error,
      needsReconnect: !!a.needsReconnect,
      canWrite: !!a.tokens?.scope?.includes("calendar.events"),
      calendars: a.calendars.map((c) => {
        const key = identity(a, c.id);
        const dup = c.selected && owner.has(key) ? owner.get(key) : undefined;
        if (c.selected && !owner.has(key)) owner.set(key, a.email);
        return { id: c.id, name: c.name, color: c.color, selected: c.selected, ...(dup ? { duplicateOf: dup } : {}) };
      }),
    }));
    return { account: list[0]?.email ?? null, accounts: out };
  },

  async configure(ctx, body) {
    const ids = body.selectedCalendarIds;
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new OAuthError("selectedCalendarIds must be a list of calendar ids", "bad_request");
    const list = accounts(ctx);
    const acct = typeof body.account === "string" ? list.find((a) => a.id === body.account) : list.length === 1 ? list[0] : undefined;
    if (!acct) throw new OAuthError("Say which account (account: <email>) to configure.", "bad_request");
    acct.calendars = acct.calendars.map((c) => ({ ...c, selected: ids.includes(c.id) }));
    save(ctx, list);
  },
};

// ---------- used by agent delegation, only after the user approves ----------

/** Add an event to an account's primary calendar. Returns a link to it. */
export async function addEvent(
  ctx: IntegrationContext,
  p: { account?: string | null; title: string; start: string; end: string; description?: string | null },
): Promise<{ url: string; account: string }> {
  const list = accounts(ctx);
  const acct = p.account ? list.find((a) => a.id === p.account!.toLowerCase()) : list.find((a) => a.tokens.scope.includes("calendar.events"));
  if (!acct) throw new OAuthError(p.account ? `Calendar account ${p.account} isn't connected.` : 'No calendar allows adding events yet. Click "Allow adding events" on a Google Calendar account under Integrations, then approve again.', "bad_request");
  if (!acct.tokens.scope.includes("calendar.events"))
    throw new OAuthError(`Adding events isn't allowed for ${acct.email} yet. Click "Allow adding events" on its Calendar row under Integrations, then approve again.`, "needs_permission");
  const start = Date.parse(p.start);
  const end = Date.parse(p.end);
  if (!(start < end)) throw new OAuthError("The event's end must be after its start.", "bad_request");
  try {
    const token = await accessToken(ctx, acct);
    const res = await ctx.fetch(`${API}/calendars/primary/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        summary: p.title,
        description: [p.description, "Added by ADHD Dashboard after you approved it."].filter(Boolean).join("\n\n"),
        start: { dateTime: new Date(start).toISOString() },
        end: { dateTime: new Date(end).toISOString() },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(json?.error?.message ?? `Google Calendar couldn't add the event (${res.status})`);
    return { url: json.htmlLink ?? "https://calendar.google.com", account: acct.email };
  } finally {
    ctx.replaceConfig({ accounts: list });
  }
}
