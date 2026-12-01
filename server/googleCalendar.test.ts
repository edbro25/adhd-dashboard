import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { createProject } from "./repo";
import { getDashboard } from "./dashboard";
import { matchProject } from "./calendar";
import { MIN, HOUR, startOfDay, addDays } from "./time";

// ---------- a fake Google with two accounts, reached through the injected fetch ----------
const ME = "me@example.com";
const WORK = "work@example.com";
const SHARED = "team@group.calendar.google.com"; // shared into both accounts

function fakeGoogle(base: number) {
  const calls: string[] = [];
  const iso = (t: number) => new Date(t).toISOString();
  const state = {
    revokedRefresh: new Set<string>(), // refresh tokens Google now rejects
    revoked: [] as string[], // tokens the app revoked on disconnect
    tokenCount: 0,
    accessOwner: new Map<string, string>(), // access token → account email
    calendars: {
      [ME]: [
        { id: "primary", summary: ME, primary: true, backgroundColor: "#3987e5" },
        { id: SHARED, summary: "Team", selected: false },
      ],
      [WORK]: [
        { id: "primary", summary: WORK, primary: true },
        { id: SHARED, summary: "Team", selected: true },
      ],
    } as Record<string, any[]>,
    events: {
      [`${ME}/primary`]: [
        { id: "e1", summary: "SPAT standup", start: { dateTime: iso(base + 10 * MIN) }, end: { dateTime: iso(base + 40 * MIN) }, htmlLink: "https://calendar.google.com/e1" },
        { id: "e2", summary: "Lunch", start: { dateTime: iso(base + 3 * HOUR) }, end: { dateTime: iso(base + 4 * HOUR) } },
        { id: "e3", summary: "Wonder Create review", status: "cancelled", start: { dateTime: iso(base + HOUR) }, end: { dateTime: iso(base + 2 * HOUR) } },
        { id: "e4", summary: "Walmart sync", attendees: [{ self: true, responseStatus: "declined" }], start: { dateTime: iso(base + HOUR) }, end: { dateTime: iso(base + 2 * HOUR) } },
        { id: "e5", summary: "Coloring Book print day", start: { date: dayStr(addDays(base, 1)) }, end: { date: dayStr(addDays(base, 2)) } },
      ],
      [`${WORK}/primary`]: [
        { id: "w1", summary: "Walmart vendor call", start: { dateTime: iso(base + 2 * HOUR) }, end: { dateTime: iso(base + 3 * HOUR) } },
      ],
      [`${ME}/${SHARED}`]: [{ id: "t1", summary: "Team offsite", start: { dateTime: iso(base + 5 * HOUR) }, end: { dateTime: iso(base + 6 * HOUR) } }],
      [`${WORK}/${SHARED}`]: [{ id: "t1", summary: "Team offsite", start: { dateTime: iso(base + 5 * HOUR) }, end: { dateTime: iso(base + 6 * HOUR) } }],
    } as Record<string, any[]>,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;
  const issue = (email: string) => {
    const t = `access-${++state.tokenCount}`;
    state.accessOwner.set(t, email);
    return t;
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.origin}${url.pathname}`);
    if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
      const body = new URLSearchParams(String(init?.body));
      if (body.get("grant_type") === "refresh_token") {
        const rt = body.get("refresh_token")!;
        if (state.revokedRefresh.has(rt)) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        return json(200, { access_token: issue(rt === "refresh-work" ? WORK : ME), expires_in: 3600, scope: "https://www.googleapis.com/auth/calendar.readonly" });
      }
      expect(body.get("code_verifier")).toBeTruthy();
      const email = body.get("code") === "work-code" ? WORK : ME; // which Google account the user picked
      return json(200, {
        access_token: issue(email), refresh_token: email === WORK ? "refresh-work" : "refresh-secret", expires_in: 3600, id_token: idToken(email),
        scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.readonly",
      });
    }
    if (url.href.startsWith("https://oauth2.googleapis.com/revoke")) {
      state.revoked.push(url.searchParams.get("token")!);
      return json(200, {});
    }
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "");
    const owner = state.accessOwner.get(token);
    if (!owner) return json(401, { error: { message: "Invalid Credentials" } });
    if (url.pathname.endsWith("/users/me/calendarList")) return json(200, { items: state.calendars[owner] });
    const m = url.pathname.match(/\/calendars\/([^/]+)\/events$/);
    if (m) return json(200, { items: state.events[`${owner}/${decodeURIComponent(m[1])}`] ?? [] });
    return json(404, { error: { message: "not found" } });
  }) as typeof fetch;
  return { fetchImpl, state, calls };
}
function dayStr(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------- harness: real Express routes over a real socket ----------
let db: DB, server: Server, baseUrl: string, clock: number, google: ReturnType<typeof fakeGoogle>;
const env = { GOOGLE_CLIENT_ID: "client-123", GOOGLE_CLIENT_SECRET: "shh" } as NodeJS.ProcessEnv;
let envNow: NodeJS.ProcessEnv;

async function api(path: string, init?: RequestInit & { json?: unknown }) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    ...init,
    redirect: "manual",
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  const isJson = res.headers.get("content-type")?.includes("json");
  return { status: res.status, location: res.headers.get("location"), body: isJson && text ? JSON.parse(text) : null, text };
}

async function connect(code = "auth-code", account?: string) {
  const r = await api("/integrations/google-calendar/connect", { method: "POST", json: account ? { account } : {} });
  const u = new URL(r.body.authUrl);
  return { ...(await api(`/integrations/google-calendar/callback?state=${u.searchParams.get("state")}&code=${code}`)), authUrl: u };
}
const info = async () => (await api("/integrations")).body.find((i: any) => i.id === "google-calendar");
const eventsOn = async (from: number, to = from) => (await api(`/calendar/events?from=${dayStr(from)}&to=${dayStr(to)}`)).body;
const titles = async (from: number, to = from) => (await eventsOn(from, to)).map((e: any) => e.title);

beforeEach(async () => {
  db = openDb(":memory:");
  clock = new Date().setHours(9, 0, 0, 0); // 9am today, so "today" events are stable
  google = fakeGoogle(clock);
  envNow = { ...env };
  ["SPAT", "Walmart", "Wonder Create", "Coloring Book"].forEach((name) => createProject(db, { name }));
  const app = express();
  app.use("/api", apiRouter(db, { fetch: google.fetchImpl, env: envNow, baseUrl: "http://127.0.0.1:3000", now: () => clock }));
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => (server.close(() => r()), server.closeAllConnections())));

describe("Google Calendar: connecting", () => {
  it("explains what's missing when OAuth credentials aren't set", async () => {
    delete envNow.GOOGLE_CLIENT_ID;
    const r = await api("/integrations/google-calendar/connect", { method: "POST" });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("GOOGLE_CLIENT_ID");
    expect((await info()).missingEnv).toEqual(["GOOGLE_CLIENT_ID"]);
  });

  it("builds a PKCE, read-only, loopback auth URL that lets you pick the account", async () => {
    const r = await api("/integrations/google-calendar/connect", { method: "POST" });
    const u = new URL(r.body.authUrl);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("client_id")).toBe("client-123");
    expect(u.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:3000/api/integrations/google-calendar/callback");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get("scope")).toContain("calendar.readonly");
    expect(u.searchParams.get("scope")).not.toMatch(/calendar(\.events)?( |$)/); // never the read-write scope
    expect(u.searchParams.get("prompt")).toContain("select_account");
    expect(u.searchParams.get("access_type")).toBe("offline");
  });

  it("rejects a callback whose state didn't come from this app", async () => {
    const r = await api("/integrations/google-calendar/callback?state=forged&code=x");
    expect(r.status).toBe(302);
    expect(r.location).toMatch(/^\/integrations\?error=/);
    expect(google.calls.some((c) => c.includes("/token"))).toBe(false);
  });

  it("connects, syncs selected calendars, and auto-links events to projects", async () => {
    expect((await connect()).location).toBe("/integrations?connected=google-calendar");
    const i = await info();
    expect(i).toMatchObject({ status: "connected", account: ME, lastError: null });
    expect(i.accounts).toHaveLength(1);
    expect(i.accounts[0].calendars.map((c: any) => [c.id, c.selected])).toEqual([["primary", true], [SHARED, false]]);

    // Secrets never leave the server.
    const everything = (await api("/integrations")).text + (await api("/dashboard")).text;
    expect(everything).not.toContain("refresh-secret");
    expect(everything).not.toMatch(/access-\d/);

    const events = await eventsOn(clock, addDays(clock, 1));
    expect(events.map((e: any) => e.title)).toEqual(["SPAT standup", "Lunch", "Coloring Book print day"]); // cancelled + declined skipped
    const spat = events.find((e: any) => e.title === "SPAT standup");
    expect(spat).toMatchObject({ projectSource: "auto", allDay: false, projectId: 1, calendarId: `${ME}|primary` });
    const allDay = events.find((e: any) => e.allDay);
    expect(allDay.startAt).toBe(startOfDay(addDays(clock, 1)));
    expect(allDay.projectId).toBe(4);
  });
});

describe("Google Calendar: multiple accounts", () => {
  it("adds a second account; both sync, and a calendar shared into both shows once", async () => {
    await connect();
    await connect("work-code");
    const i = await info();
    expect(i.accounts.map((a: any) => a.email)).toEqual([ME, WORK]);
    // Work account defaults to its shared "Team" calendar being visible; personal account has it off.
    expect(await titles(clock)).toEqual(["SPAT standup", "Walmart vendor call", "Lunch", "Team offsite"]);

    // Turn the shared calendar on in the first account too: still one copy, and the UI is told why.
    await api("/integrations/google-calendar", { method: "PATCH", json: { account: ME, selectedCalendarIds: ["primary", SHARED] } });
    expect((await titles(clock)).filter((t: string) => t === "Team offsite")).toHaveLength(1);
    const work = (await info()).accounts.find((a: any) => a.email === WORK);
    expect(work.calendars.find((c: any) => c.id === SHARED).duplicateOf).toBe(ME);
  });

  it("keeps syncing the other accounts when one account's access expires", async () => {
    await connect();
    await connect("work-code");
    google.state.revokedRefresh.add("refresh-work");
    clock += 2 * HOUR; // access tokens expired → refresh needed
    const r = await api("/integrations/google-calendar/sync", { method: "POST" });
    expect(r.status).toBe(200); // partial success is still success

    const i = await info();
    expect(i.status).toBe("connected");
    expect(i.accounts.find((a: any) => a.email === ME).error).toBeNull();
    expect(i.accounts.find((a: any) => a.email === WORK).error).toMatch(/work@example\.com.*Reconnect/);
    // The broken account's events are kept until it's reconnected, not wiped.
    expect(await titles(startOfDay(clock))).toContain("Walmart vendor call");

    // Reconnect just that account (pre-selected via login_hint); the error clears.
    const again = await connect("work-code", WORK);
    expect(again.authUrl.searchParams.get("login_hint")).toBe(WORK);
    google.state.revokedRefresh.delete("refresh-work");
    expect((await info()).accounts.every((a: any) => a.error === null)).toBe(true);
  });

  it("flags 'needs attention' only when every account's access has expired", async () => {
    await connect();
    google.state.revokedRefresh.add("refresh-secret");
    clock += 2 * HOUR;
    const r = await api("/integrations/google-calendar/sync", { method: "POST" });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/Reconnect/);
    expect((await info()).status).toBe("error");
  });

  it("disconnects one account, keeping the other and its events", async () => {
    await connect();
    await connect("work-code");
    const r = await api("/integrations/google-calendar/disconnect", { method: "POST", json: { account: WORK } });
    expect(r.body.accounts.map((a: any) => a.email)).toEqual([ME]);
    expect(r.body.status).toBe("connected");
    expect(google.state.revoked).toEqual(["refresh-work"]);
    expect(await titles(clock)).toEqual(["SPAT standup", "Lunch"]);
  });

  it("disconnecting the last account revokes it and removes everything", async () => {
    await connect();
    const r = await api("/integrations/google-calendar/disconnect", { method: "POST", json: {} });
    expect(r.body).toMatchObject({ status: "disconnected", account: null, accounts: [] });
    expect(google.state.revoked).toEqual(["refresh-secret"]);
    expect(await eventsOn(clock, addDays(clock, 1))).toEqual([]);
  });

  it("reconnecting the same account doesn't duplicate it", async () => {
    await connect();
    await connect();
    expect((await info()).accounts).toHaveLength(1);
  });
});

describe("Google Calendar: rejected tokens", () => {
  const forgetAccessTokens = (email: string) => {
    for (const [t, owner] of google.state.accessOwner) if (owner === email) google.state.accessOwner.delete(t);
  };

  it("recovers by itself when Google rejects an access token that hasn't expired yet", async () => {
    await connect();
    forgetAccessTokens(ME); // Google drops the access token early; the refresh token still works
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200);
    expect((await info()).accounts[0]).toMatchObject({ error: null, needsReconnect: false });
  });

  it("asks to reconnect (red, not amber) when access was revoked", async () => {
    await connect();
    await connect("work-code");
    forgetAccessTokens(WORK);
    google.state.revokedRefresh.add("refresh-work");
    await api("/integrations/google-calendar/sync", { method: "POST" });
    const work = (await info()).accounts.find((a: any) => a.email === WORK);
    expect(work.needsReconnect).toBe(true);
    expect(work.error).toMatch(/work@example\.com.*Reconnect/);
  });

  it("disconnecting doesn't revoke Google access that Gmail still uses for the same account", async () => {
    await connect();
    db.prepare("INSERT INTO integrations (id, enabled, status, config) VALUES ('gmail', 1, 'connected', ?)").run(JSON.stringify({ accounts: [{ id: ME, email: ME }] }));
    await api("/integrations/google-calendar/disconnect", { method: "POST", json: { account: ME } });
    expect(google.state.revoked).toEqual([]); // revoking would also have cut off Gmail
    expect(await eventsOn(clock)).toEqual([]); // but Calendar's data is still removed locally

    await connect();
    db.prepare("UPDATE integrations SET config = ? WHERE id = 'gmail'").run(JSON.stringify({ accounts: [] }));
    await api("/integrations/google-calendar/disconnect", { method: "POST", json: { account: ME } });
    expect(google.state.revoked).toEqual(["refresh-secret"]); // nobody else uses it now: revoke
  });
});

describe("Google Calendar: syncing", () => {
  it("keeps manual links across syncs and drops events deleted upstream", async () => {
    await connect();
    const id = `google-calendar:${ME}|primary:e2`;
    const linked = await api(`/calendar/events/${encodeURIComponent(id)}`, { method: "PATCH", json: { projectId: 2 } });
    expect(linked.body).toMatchObject({ projectId: 2, projectSource: "manual" });

    google.state.events[`${ME}/primary`] = google.state.events[`${ME}/primary`].filter((e) => e.id !== "e1"); // deleted in Google
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200);
    const events = await eventsOn(clock);
    expect(events.map((e: any) => e.title)).toEqual(["Lunch"]);
    expect(events[0]).toMatchObject({ projectId: 2, projectSource: "manual" });
  });

  it("refreshes an expired access token", async () => {
    await connect();
    clock += 2 * HOUR;
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200);
    expect(google.calls.filter((c) => c.endsWith("/token")).length).toBe(2); // code exchange + one refresh
  });

  it("shows upcoming events on the dashboard and nudges before a meeting", async () => {
    await connect();
    const d = getDashboard(db, clock);
    expect(d.upcoming.map((e) => e.title)).toEqual(["Coloring Book print day", "SPAT standup", "Lunch"]); // all-day first
    expect(d.insights.find((i) => i.kind === "meeting")?.message).toBe("SPAT standup starts in 10 min.");
  });

  it("upgrades a single-account connection from before multi-account support, keeping event links", async () => {
    // Shape written by the previous version, plus one manually linked event in the old id format.
    db.prepare("INSERT INTO integrations (id, enabled, status, config) VALUES ('google-calendar', 1, 'connected', ?)").run(
      JSON.stringify({
        account: ME,
        tokens: { accessToken: "stale", refreshToken: "refresh-secret", expiresAt: 0, scope: "calendar.readonly" },
        calendars: [{ id: "primary", name: ME, color: null, selected: true }],
      }),
    );
    db.prepare(
      `INSERT INTO calendar_events (id, integration_id, calendar_id, title, start_at, end_at, project_id, project_source, synced_at)
       VALUES ('google-calendar:primary:e2', 'google-calendar', 'primary', 'Lunch', ?, ?, 2, 'manual', 0)`,
    ).run(clock + 3 * HOUR, clock + 4 * HOUR);

    expect((await info()).accounts.map((a: any) => a.email)).toEqual([ME]);
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200); // refresh works with old tokens
    const lunch = (await eventsOn(clock)).find((e: any) => e.title === "Lunch");
    expect(lunch).toMatchObject({ id: `google-calendar:${ME}|primary:e2`, projectId: 2, projectSource: "manual" });
  });
});

describe("matchProject", () => {
  const projects = [{ id: 1, name: "Wonder" }, { id: 2, name: "Wonder Create" }, { id: 3, name: "SPAT" }];
  it("matches whole words, longest name first, case-insensitively", () => {
    expect(matchProject("Wonder Create: storyboard", projects)).toBe(2);
    expect(matchProject("spat — deploy", projects)).toBe(3);
    expect(matchProject("Spatula shopping", projects)).toBeNull();
  });
});
