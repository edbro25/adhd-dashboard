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

// ---------- a fake Google that the integration talks to through the injected fetch ----------
function fakeGoogle(base: number) {
  const calls: string[] = [];
  const state = {
    refreshRevoked: false,
    revoked: [] as string[],
    tokenCount: 0,
    events: {
      primary: [
        { id: "e1", summary: "SPAT standup", start: { dateTime: new Date(base + 10 * MIN).toISOString() }, end: { dateTime: new Date(base + 40 * MIN).toISOString() }, htmlLink: "https://calendar.google.com/e1" },
        { id: "e2", summary: "Lunch", start: { dateTime: new Date(base + 3 * HOUR).toISOString() }, end: { dateTime: new Date(base + 4 * HOUR).toISOString() } },
        { id: "e3", summary: "Wonder Create review", status: "cancelled", start: { dateTime: new Date(base + HOUR).toISOString() }, end: { dateTime: new Date(base + 2 * HOUR).toISOString() } },
        { id: "e4", summary: "Walmart sync", attendees: [{ self: true, responseStatus: "declined" }], start: { dateTime: new Date(base + HOUR).toISOString() }, end: { dateTime: new Date(base + 2 * HOUR).toISOString() } },
        { id: "e5", summary: "Coloring Book print day", start: { date: dayStr(addDays(base, 1)) }, end: { date: dayStr(addDays(base, 2)) } },
      ] as any[],
      "team@group.calendar.google.com": [
        { id: "t1", summary: "Team offsite", start: { dateTime: new Date(base + 5 * HOUR).toISOString() }, end: { dateTime: new Date(base + 6 * HOUR).toISOString() } },
      ] as any[],
    } as Record<string, any[]>,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const idToken = `x.${Buffer.from(JSON.stringify({ email: "me@example.com" })).toString("base64url")}.y`;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.origin}${url.pathname}`);
    if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
      const body = new URLSearchParams(String(init?.body));
      if (body.get("grant_type") === "refresh_token") {
        if (state.refreshRevoked) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        return json(200, { access_token: `access-${++state.tokenCount}`, expires_in: 3600, scope: "https://www.googleapis.com/auth/calendar.readonly" });
      }
      expect(body.get("code_verifier")).toBeTruthy();
      return json(200, {
        access_token: `access-${++state.tokenCount}`, refresh_token: "refresh-secret", expires_in: 3600, id_token: idToken,
        scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.readonly",
      });
    }
    if (url.href.startsWith("https://oauth2.googleapis.com/revoke")) {
      state.revoked.push(url.searchParams.get("token")!);
      return json(200, {});
    }
    const auth = (init?.headers as Record<string, string>)?.Authorization;
    expect(auth).toMatch(/^Bearer access-\d+$/);
    if (url.pathname.endsWith("/users/me/calendarList"))
      return json(200, {
        items: [
          { id: "primary", summary: "me@example.com", primary: true, backgroundColor: "#3987e5" },
          { id: "team@group.calendar.google.com", summary: "Team", selected: false },
        ],
      });
    const m = url.pathname.match(/\/calendars\/([^/]+)\/events$/);
    if (m) return json(200, { items: state.events[decodeURIComponent(m[1])] ?? [] });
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

async function connect() {
  const r = await api("/integrations/google-calendar/connect", { method: "POST" });
  const state = new URL(r.body.authUrl).searchParams.get("state");
  return api(`/integrations/google-calendar/callback?state=${state}&code=auth-code`);
}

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

describe("Google Calendar integration", () => {
  it("explains what's missing when OAuth credentials aren't set", async () => {
    delete envNow.GOOGLE_CLIENT_ID;
    const r = await api("/integrations/google-calendar/connect", { method: "POST" });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("GOOGLE_CLIENT_ID");
    const list = await api("/integrations");
    expect(list.body.find((i: any) => i.id === "google-calendar").missingEnv).toEqual(["GOOGLE_CLIENT_ID"]);
  });

  it("builds a PKCE, read-only, loopback auth URL", async () => {
    const r = await api("/integrations/google-calendar/connect", { method: "POST" });
    const u = new URL(r.body.authUrl);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("client_id")).toBe("client-123");
    expect(u.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:3000/api/integrations/google-calendar/callback");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get("scope")).toContain("calendar.readonly");
    expect(u.searchParams.get("scope")).not.toMatch(/calendar(\.events)?( |$)/); // never the read-write scope
    expect(u.searchParams.get("access_type")).toBe("offline");
  });

  it("rejects a callback whose state didn't come from this app", async () => {
    const r = await api("/integrations/google-calendar/callback?state=forged&code=x");
    expect(r.status).toBe(302);
    expect(r.location).toMatch(/^\/integrations\?error=/);
    expect(google.calls.some((c) => c.includes("/token"))).toBe(false);
  });

  it("connects, syncs selected calendars, and auto-links events to projects", async () => {
    const r = await connect();
    expect(r.location).toBe("/integrations?connected=google-calendar");

    const info = (await api("/integrations")).body.find((i: any) => i.id === "google-calendar");
    expect(info).toMatchObject({ status: "connected", account: "me@example.com", lastError: null });
    expect(info.calendars.map((c: any) => [c.id, c.selected])).toEqual([["primary", true], ["team@group.calendar.google.com", false]]);

    // Secrets never leave the server.
    const everything = (await api("/integrations")).text + (await api("/dashboard")).text;
    expect(everything).not.toContain("refresh-secret");
    expect(everything).not.toContain("access-1");

    const events = (await api(`/calendar/events?from=${dayStr(clock)}&to=${dayStr(addDays(clock, 1))}`)).body;
    expect(events.map((e: any) => e.title)).toEqual(["SPAT standup", "Lunch", "Coloring Book print day"]); // cancelled + declined skipped, team calendar off
    const spat = events.find((e: any) => e.title === "SPAT standup");
    expect(spat).toMatchObject({ projectSource: "auto", allDay: false });
    expect(spat.projectId).toBe(1);
    const allDay = events.find((e: any) => e.allDay);
    expect(allDay.startAt).toBe(startOfDay(addDays(clock, 1)));
    expect(allDay.projectId).toBe(4);
  });

  it("keeps manual links across syncs and drops events deleted upstream", async () => {
    await connect();
    const id = "google-calendar:primary:e2";
    const linked = await api(`/calendar/events/${encodeURIComponent(id)}`, { method: "PATCH", json: { projectId: 2 } });
    expect(linked.body).toMatchObject({ projectId: 2, projectSource: "manual" });

    google.state.events.primary = google.state.events.primary.filter((e) => e.id !== "e1"); // deleted in Google
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200);

    const events = (await api(`/calendar/events?from=${dayStr(clock)}&to=${dayStr(clock)}`)).body;
    expect(events.map((e: any) => e.title)).toEqual(["Lunch"]);
    expect(events[0]).toMatchObject({ projectId: 2, projectSource: "manual" });
  });

  it("syncs a calendar once the user selects it", async () => {
    await connect();
    const r = await api("/integrations/google-calendar", { method: "PATCH", json: { selectedCalendarIds: ["primary", "team@group.calendar.google.com"] } });
    expect(r.body.calendars.every((c: any) => c.selected)).toBe(true);
    const titles = (await api(`/calendar/events?from=${dayStr(clock)}&to=${dayStr(clock)}`)).body.map((e: any) => e.title);
    expect(titles).toContain("Team offsite");
  });

  it("refreshes an expired access token, and asks to reconnect when refresh is revoked", async () => {
    await connect();
    clock += 2 * HOUR; // access token (1h) expired
    expect((await api("/integrations/google-calendar/sync", { method: "POST" })).status).toBe(200);
    expect(google.calls.filter((c) => c.endsWith("/token")).length).toBe(2); // code exchange + one refresh

    google.state.refreshRevoked = true;
    clock += 2 * HOUR;
    const r = await api("/integrations/google-calendar/sync", { method: "POST" });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/Reconnect/);
    const info = (await api("/integrations")).body.find((i: any) => i.id === "google-calendar");
    expect(info.status).toBe("error");
  });

  it("shows upcoming events on the dashboard and nudges before a meeting", async () => {
    await connect();
    const d = getDashboard(db, clock);
    expect(d.upcoming.map((e) => e.title)).toEqual(["Coloring Book print day", "SPAT standup", "Lunch"]); // all-day first
    expect(d.insights.find((i) => i.kind === "meeting")?.message).toBe("SPAT standup starts in 10 min.");
  });

  it("disconnects: revokes the token and removes synced events", async () => {
    await connect();
    const r = await api("/integrations/google-calendar/disconnect", { method: "POST" });
    expect(r.body).toMatchObject({ status: "disconnected", account: null });
    expect(google.state.revoked).toEqual(["refresh-secret"]);
    expect((await api(`/calendar/events?from=${dayStr(clock)}&to=${dayStr(addDays(clock, 1))}`)).body).toEqual([]);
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
