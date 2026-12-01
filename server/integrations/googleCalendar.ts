// Google Calendar integration: read-only. Shows upcoming meetings, links events to projects,
// and lets the dashboard compare scheduled time with tracked time.
import { clearEvents, replaceEvents, type IncomingEvent } from "../calendar";
import { addDays, startOfDay } from "../time";
import { exchangeCode, OAuthError, refreshTokens, revoke, startAuth, takePending, type GoogleTokens } from "./googleOAuth";
import type { Integration, IntegrationContext } from "./types";

const ID = "google-calendar";
const API = "https://www.googleapis.com/calendar/v3";
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly"];
const PAST_DAYS = 30;
const FUTURE_DAYS = 30;

interface CalendarInfo {
  id: string;
  name: string;
  color: string | null;
  selected: boolean;
}
interface Config {
  tokens?: GoogleTokens;
  account?: string | null;
  calendars?: CalendarInfo[];
}

function creds(ctx: IntegrationContext) {
  const clientId = ctx.env.GOOGLE_CLIENT_ID;
  const clientSecret = ctx.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new OAuthError("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first (see docs/GOOGLE_CALENDAR.md).", "missing_env");
  return { clientId, clientSecret };
}

/** A valid access token, refreshing it when it's about to expire. */
async function accessToken(ctx: IntegrationContext): Promise<string> {
  const cfg = ctx.getConfig<Config>();
  if (!cfg.tokens) throw new OAuthError("Google Calendar isn't connected. Click Reconnect.", "not_connected");
  if (cfg.tokens.expiresAt - 60_000 > ctx.now()) return cfg.tokens.accessToken;
  if (!cfg.tokens.refreshToken) throw new OAuthError("Google access expired. Reconnect Google Calendar.", "invalid_grant");
  try {
    const tokens = await refreshTokens(ctx.fetch, { refreshToken: cfg.tokens.refreshToken, ...creds(ctx), now: ctx.now() });
    ctx.setConfig({ tokens });
    return tokens.accessToken;
  } catch (e) {
    if (e instanceof OAuthError && e.code === "invalid_grant")
      throw new OAuthError("Google access expired or was revoked. Reconnect Google Calendar. (Apps in Google's “Testing” mode must reconnect every 7 days.)", "invalid_grant");
    throw e;
  }
}

async function get<T>(ctx: IntegrationContext, path: string, params: Record<string, string> = {}): Promise<T> {
  const token = await accessToken(ctx);
  const url = `${API}${path}?${new URLSearchParams(params)}`;
  const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const json = (await res.json().catch(() => ({}))) as any;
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

async function listCalendars(ctx: IntegrationContext): Promise<CalendarInfo[]> {
  const prev = new Map((ctx.getConfig<Config>().calendars ?? []).map((c) => [c.id, c.selected]));
  const out: CalendarInfo[] = [];
  let pageToken: string | undefined;
  do {
    const page = await get<{ items?: any[]; nextPageToken?: string }>(ctx, "/users/me/calendarList", { minAccessRole: "reader", ...(pageToken ? { pageToken } : {}) });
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

async function listCalendarEvents(ctx: IntegrationContext, calendarId: string, from: number, to: number): Promise<IncomingEvent[]> {
  const out: IncomingEvent[] = [];
  let pageToken: string | undefined;
  do {
    const page = await get<{ items?: any[]; nextPageToken?: string }>(ctx, `/calendars/${encodeURIComponent(calendarId)}/events`, {
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      singleEvents: "true", // expand recurring events
      orderBy: "startTime",
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    });
    for (const e of page.items ?? []) {
      if (e.status === "cancelled") continue;
      // Skip events the user declined.
      if (e.attendees?.some((a: any) => a.self && a.responseStatus === "declined")) continue;
      const s = parseWhen(e.start);
      const en = parseWhen(e.end);
      if (!s || !en || !(en.t > s.t)) continue;
      out.push({
        id: `${ID}:${calendarId}:${e.id}`,
        integrationId: ID,
        calendarId,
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
  description: "See upcoming meetings, link events to projects, and compare scheduled time with what you actually tracked.",
  scopes: [
    { id: "calendar.readonly", description: "Read your calendars and events" },
    { id: "email", description: "See your Google account's email address, to show which account is connected" },
  ],
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],

  async connect(ctx) {
    const { clientId } = creds(ctx);
    ctx.setStatus("connecting");
    return { authUrl: startAuth({ integrationId: ID, clientId, redirectUri: ctx.redirectUri, scopes: SCOPES, now: ctx.now() }).authUrl };
  },

  async handleCallback(ctx, params) {
    if (params.get("error")) {
      ctx.setStatus("disconnected");
      throw new OAuthError(params.get("error") === "access_denied" ? "You cancelled the Google sign-in." : `Google returned an error: ${params.get("error")}`, "denied");
    }
    const verifier = takePending(params.get("state"), ID, ctx.now());
    const code = params.get("code");
    if (!code) throw new OAuthError("Google didn't return an authorization code.", "no_code");
    const t = await exchangeCode(ctx.fetch, { code, verifier, ...creds(ctx), redirectUri: ctx.redirectUri, now: ctx.now() });
    if (!t.scope.includes("calendar.readonly"))
      throw new OAuthError("Calendar access wasn't granted. Connect again and tick the calendar permission.", "scope");
    const { email, ...tokens } = t;
    ctx.replaceConfig({ tokens, account: email });
    ctx.setStatus("connected");
  },

  async disconnect(ctx) {
    const cfg = ctx.getConfig<Config>();
    const token = cfg.tokens?.refreshToken ?? cfg.tokens?.accessToken;
    if (token) await revoke(ctx.fetch, token);
    ctx.replaceConfig({});
    clearEvents(ctx.db, ID);
    ctx.setStatus("disconnected");
  },

  async sync(ctx) {
    const calendars = await listCalendars(ctx);
    ctx.setConfig({ calendars });
    const now = ctx.now();
    const from = addDays(startOfDay(now), -PAST_DAYS);
    const to = addDays(startOfDay(now), FUTURE_DAYS + 1);
    const selected = calendars.filter((c) => c.selected);
    const events = (await Promise.all(selected.map((c) => listCalendarEvents(ctx, c.id, from, to)))).flat();
    replaceEvents(ctx.db, ID, selected.map((c) => c.id), from, to, events, now);
    return { items: events.length };
  },

  describe(ctx) {
    const cfg = ctx.getConfig<Config>();
    return { account: cfg.account ?? null, calendars: cfg.calendars ?? [] };
  },

  async configure(ctx, body) {
    const ids = body.selectedCalendarIds;
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new OAuthError("selectedCalendarIds must be a list of calendar ids", "bad_request");
    const calendars = (ctx.getConfig<Config>().calendars ?? []).map((c) => ({ ...c, selected: ids.includes(c.id) }));
    ctx.setConfig({ calendars });
  },
};
