import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { createProject } from "./repo";
import { getDashboard } from "./dashboard";
import { summarizeThread, MAX_FETCHES_PER_SYNC } from "./integrations/gmail";
import { DAY_MS, HOUR } from "./time";

const ME = "me@example.com";
const WORK = "me@work.com";

// ---------- fake Gmail (two accounts) ----------
type Msg = { from: string; to?: string; cc?: string; subject?: string; labels: string[]; at: number; snippet?: string; extra?: Record<string, string> };
function fakeGmail(now: number) {
  const calls: string[] = [];
  const msg = (m: Msg, i: number) => ({
    id: `m${i}`, labelIds: m.labels, snippet: m.snippet ?? "", internalDate: String(m.at),
    payload: { headers: [
      { name: "From", value: m.from }, { name: "To", value: m.to ?? "" }, { name: "Cc", value: m.cc ?? "" }, { name: "Subject", value: m.subject ?? "" },
      ...Object.entries(m.extra ?? {}).map(([name, value]) => ({ name, value })),
    ] },
  });
  const state = {
    revokedRefresh: new Set<string>(),
    apiDisabled: false,
    quotaAfter: null as number | null, // start returning 429 after this many thread fetches
    threadGets: 0,
    accessOwner: new Map<string, string>(),
    tokenCount: 0,
    threads: {
      [ME]: {
        t1: { h: "1", msgs: [{ from: "Jane Vendor <jane@vendor.com>", to: ME, subject: "Walmart pricing question", labels: ["INBOX", "UNREAD"], at: now - 2 * HOUR, snippet: "Could you confirm the Q1 numbers &amp; send the sheet?" }] },
        t2: { h: "1", msgs: [
          { from: "Bob <bob@client.com>", to: ME, subject: "SPAT proposal", labels: ["INBOX"], at: now - 6 * DAY_MS },
          { from: `Me <${ME}>`, to: "bob@client.com", subject: "Re: SPAT proposal", labels: ["SENT"], at: now - 5 * DAY_MS },
        ] },
        t3: { h: "1", msgs: [{ from: "Weekly Digest <news@digest.com>", to: ME, subject: "Your weekly digest", labels: ["INBOX", "IMPORTANT"], at: now - HOUR, extra: { "List-Unsubscribe": "<mailto:u@digest.com>" } }] },
        t4: { h: "1", msgs: [{ from: "Pal <pal@friends.com>", to: ME, subject: "Dinner?", labels: ["INBOX"], at: now - 3 * HOUR }] },
        t5: { h: "1", msgs: [{ from: "Ann <ann@studio.com>", to: ME, subject: "Contract draft", labels: ["INBOX", "STARRED"], at: now - 4 * HOUR }] },
        t6: { h: "1", msgs: [{ from: `Me <${ME}>`, to: ME, subject: "note to self", labels: ["SENT", "INBOX"], at: now - 4 * DAY_MS }] },
        t7: { h: "1", msgs: [{ from: `Me <${ME}>`, to: "cy@x.com", subject: "Wonder Create deck", labels: ["SENT"], at: now - DAY_MS }] },
        t8: { h: "1", msgs: [{ from: "GitHub <notifications@github.com>", to: ME, subject: "[SPAT] PR merged", labels: ["INBOX", "IMPORTANT"], at: now - HOUR }] },
      } as Record<string, { h: string; msgs: Msg[]; old?: boolean }>,
      [WORK]: {
        w1: { h: "1", msgs: [{ from: "Boss <boss@work.com>", to: WORK, subject: "Budget review", labels: ["INBOX", "IMPORTANT", "UNREAD"], at: now - 30 * 60_000 }] },
      } as Record<string, { h: string; msgs: Msg[]; old?: boolean }>,
    } as Record<string, Record<string, { h: string; msgs: Msg[]; old?: boolean }>>,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const issue = (email: string) => { const t = `access-${++state.tokenCount}`; state.accessOwner.set(t, email); return t; };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}?${url.searchParams.get("format") ?? ""}`);
    if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
      const body = new URLSearchParams(String(init?.body));
      if (body.get("grant_type") === "refresh_token") {
        const rt = body.get("refresh_token")!;
        if (state.revokedRefresh.has(rt)) return json(400, { error: "invalid_grant" });
        return json(200, { access_token: issue(rt === "rt-work" ? WORK : ME), expires_in: 3600, scope: "https://www.googleapis.com/auth/gmail.readonly" });
      }
      const email = body.get("code") === "work-code" ? WORK : ME;
      return json(200, {
        access_token: issue(email), refresh_token: email === WORK ? "rt-work" : "rt-me", expires_in: 3600,
        id_token: `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`, scope: "openid email https://www.googleapis.com/auth/gmail.readonly",
      });
    }
    if (url.href.startsWith("https://oauth2.googleapis.com/revoke")) return json(200, {});
    if (state.apiDisabled) return json(403, { error: { message: "Gmail API has not been used in project 123 before or it is disabled." } });
    const owner = state.accessOwner.get(String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", ""));
    if (!owner) return json(401, { error: { message: "Invalid Credentials" } });
    const mine = state.threads[owner];
    if (url.pathname.endsWith("/threads")) {
      expect(url.searchParams.get("q")).toContain("newer_than:14d");
      return json(200, { threads: Object.entries(mine).filter(([, t]) => !t.old).map(([id, t]) => ({ id, historyId: t.h })) });
    }
    const m = url.pathname.match(/\/threads\/([^/]+)$/);
    if (m) {
      if (state.quotaAfter !== null && state.threadGets >= state.quotaAfter)
        return json(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'" } });
      state.threadGets++;
      await new Promise((r) => setTimeout(r, 2)); // let concurrent callers overlap
      return json(200, { id: m[1], messages: mine[m[1]].msgs.map(msg) });
    }
    return json(404, {});
  }) as typeof fetch;
  return { fetchImpl, state, calls };
}

// ---------- harness ----------
let db: DB, server: Server, baseUrl: string, now: number, g: ReturnType<typeof fakeGmail>;
async function api(path: string, init?: RequestInit & { json?: unknown }) {
  const r = await fetch(`${baseUrl}/api${path}`, {
    ...init, redirect: "manual",
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await r.text();
  return { status: r.status, location: r.headers.get("location"), body: text && r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null, text };
}
async function connect(code = "me-code") {
  const r = await api("/integrations/gmail/connect", { method: "POST", json: {} });
  const state = new URL(r.body.authUrl).searchParams.get("state");
  return api(`/integrations/gmail/callback?state=${state}&code=${code}`);
}
const info = async () => (await api("/integrations")).body.find((i: any) => i.id === "gmail");
const subjects = (list: { subject: string }[]) => list.map((t) => t.subject);

beforeEach(() => {
  db = openDb(":memory:");
  // A fixed 2 pm local time: dashboard nudges depend on the hour (quiet hours start at night), so a real clock made this flaky.
  const d = new Date();
  d.setHours(14, 0, 0, 0);
  now = d.getTime();
  g = fakeGmail(now);
  ["SPAT", "Walmart", "Wonder Create"].forEach((name) => createProject(db, { name }));
  const app = express();
  app.use("/api", apiRouter(db, { fetch: g.fetchImpl, env: { GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s" }, baseUrl: "http://127.0.0.1:3000", now: () => now }));
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => (server.close(() => r()), server.closeAllConnections())));

describe("Gmail integration", () => {
  it("asks only for read-only Gmail access", async () => {
    const r = await api("/integrations/gmail/connect", { method: "POST", json: {} });
    const scope = new URL(r.body.authUrl).searchParams.get("scope")!;
    expect(scope).toContain("gmail.readonly");
    expect(scope).not.toMatch(/gmail\.(modify|send|compose)|mail\.google\.com/);
  });

  it("connects two accounts and syncs metadata only", async () => {
    expect((await connect()).location).toBe("/integrations?connected=gmail");
    expect((await connect("work-code")).location).toBe("/integrations?connected=gmail");
    const i = await info();
    expect(i.accounts.map((a: any) => [a.email, a.threads])).toEqual([[ME, 8], [WORK, 1]]);
    // Thread fetches always ask for metadata, never full bodies.
    const threadGets = g.calls.filter((c) => /\/threads\/[^/?]+\?/.test(c));
    expect(threadGets.length).toBeGreaterThan(0);
    expect(threadGets.every((c) => c.endsWith("?metadata"))).toBe(true);
    // Tokens never reach the browser.
    expect((await api("/integrations")).text + (await api("/dashboard")).text).not.toMatch(/rt-me|rt-work|access-\d/);
  });

  it("shows what's waiting on you and what needs a follow-up", async () => {
    await connect();
    await connect("work-code");
    const d = getDashboard(db, now);
    expect(d.email.connected).toBe(true);
    // Project-linked first, then newest. Not: newsletter (List-Unsubscribe), GitHub notification, unflagged "Dinner?".
    expect(subjects(d.email.waiting)).toEqual(["Walmart pricing question", "Budget review", "Contract draft"]);
    const walmart = d.email.waiting[0];
    expect(walmart).toMatchObject({ projectId: 2, projectSource: "auto", lastFrom: "Jane Vendor", unread: true, account: ME });
    expect(walmart.snippet).toBe("Could you confirm the Q1 numbers & send the sheet?");
    expect(walmart.url).toBe(`https://mail.google.com/mail/?authuser=${encodeURIComponent(ME)}#all/t1`);
    expect(d.email.waiting.find((t) => t.subject === "Budget review")?.account).toBe(WORK);
    // You replied 5 days ago and heard nothing. Not: a note to yourself, or a 1-day-old email.
    expect(subjects(d.email.followUps)).toEqual(["SPAT proposal"]);
    expect(d.email.followUps[0]).toMatchObject({ lastFrom: "You", projectId: 1, messageCount: 2 });
    // Project card count + nudge
    expect(d.projects.find((p) => p.project.name === "Walmart")?.emailsWaiting).toBe(1);
    expect(d.insights.find((x) => x.kind === "email")?.message).toBe("Walmart: 1 email waiting on you.");
  });

  it("Done hides a thread until a new message arrives", async () => {
    await connect();
    const id = `${ME}|t1`;
    await api(`/email/threads/${encodeURIComponent(id)}`, { method: "PATCH", json: { done: true } });
    expect(subjects(getDashboard(db, now).email.waiting)).not.toContain("Walmart pricing question");

    now += HOUR;
    g.state.threads[ME].t1 = { h: "2", msgs: [...g.state.threads[ME].t1.msgs, { from: "Jane Vendor <jane@vendor.com>", to: ME, subject: "Re: Walmart pricing question", labels: ["INBOX", "UNREAD"], at: now - 60_000 }] };
    await api("/integrations/gmail/sync", { method: "POST" });
    expect(subjects(getDashboard(db, now).email.waiting)).toContain("Walmart pricing question");
  });

  it("manual project links stick, and unchanged threads aren't re-fetched", async () => {
    await connect();
    await api(`/email/threads/${encodeURIComponent(`${ME}|t4`)}`, { method: "PATCH", json: { projectId: 3 } });
    const before = g.calls.length;
    await api("/integrations/gmail/sync", { method: "POST" });
    expect(g.calls.slice(before).filter((c) => /\/threads\/[^/?]+\?/.test(c))).toEqual([]); // nothing changed → only the list call
    const d = getDashboard(db, now);
    expect(d.email.waiting.find((t) => t.subject === "Dinner?")).toMatchObject({ projectId: 3, projectSource: "manual" }); // now waiting: it has a project
  });

  it("drops threads that leave the 14-day window", async () => {
    await connect();
    g.state.threads[ME].t5.old = true;
    await api("/integrations/gmail/sync", { method: "POST" });
    expect(subjects(getDashboard(db, now).email.waiting)).not.toContain("Contract draft");
    expect(db.prepare("SELECT COUNT(*) c FROM email_threads WHERE thread_id = 't5'").get()).toEqual({ c: 0 });
  });

  it("one account expiring doesn't stop the other; disconnect is per account", async () => {
    await connect();
    await connect("work-code");
    g.state.revokedRefresh.add("rt-work");
    now += 2 * HOUR;
    expect((await api("/integrations/gmail/sync", { method: "POST" })).status).toBe(200);
    const i = await info();
    expect(i.accounts.find((a: any) => a.email === WORK).error).toMatch(/Reconnect/);
    expect(subjects(getDashboard(db, now).email.waiting)).toContain("Budget review"); // kept until reconnected

    const r = await api("/integrations/gmail/disconnect", { method: "POST", json: { account: WORK } });
    expect(r.body.accounts.map((a: any) => a.email)).toEqual([ME]);
    expect(subjects(getDashboard(db, now).email.waiting)).not.toContain("Budget review");
  });

  it("a rate limit keeps what was fetched, doesn't ask to reconnect, and the next sync carries on", async () => {
    for (let i = 0; i < 30; i++) g.state.threads[ME][`bulk${i}`] = { h: "1", msgs: [{ from: `P${i} <p${i}@x.com>`, to: ME, subject: `Hello ${i}`, labels: ["INBOX"], at: now - i * 60_000 }] };
    g.state.quotaAfter = 12;
    await connect();
    let a = (await info()).accounts[0];
    expect(a.error).toMatch(/slow down/);
    expect(a.needsReconnect).toBe(false);
    expect(a.threads).toBeGreaterThanOrEqual(12); // progress saved, not thrown away
    expect((await info()).status).toBe("connected"); // temporary: no "needs attention"

    g.state.quotaAfter = null; // a minute later
    await api("/integrations/gmail/sync", { method: "POST" });
    a = (await info()).accounts[0];
    expect(a).toMatchObject({ error: null, needsReconnect: false, threads: 38 });
  });

  it("fetches at most a budget of threads per sync; the rest arrive next sync", async () => {
    for (let i = 0; i < 100; i++) g.state.threads[ME][`bulk${i}`] = { h: "1", msgs: [{ from: `P${i} <p${i}@x.com>`, to: ME, subject: `Hello ${i}`, labels: ["INBOX"], at: now - i * 60_000 }] };
    await connect();
    expect(g.state.threadGets).toBe(MAX_FETCHES_PER_SYNC);
    await api("/integrations/gmail/sync", { method: "POST" });
    expect((await info()).accounts[0].threads).toBe(108);
  });

  it("overlapping sync requests share one run instead of doubling the requests", async () => {
    await connect();
    g.state.threads[ME].t1.h = "2"; // one changed thread
    const before = g.state.threadGets;
    await Promise.all([1, 2, 3].map(() => api("/integrations/gmail/sync", { method: "POST" })));
    expect(g.state.threadGets - before).toBe(1);
  });

  it("explains when the Gmail API isn't enabled", async () => {
    g.state.apiDisabled = true;
    await connect();
    const i = await info();
    expect(i.accounts[0].error).toMatch(/Gmail API isn't enabled/);
  });
});

describe("summarizeThread", () => {
  it("strips reply prefixes, names the sender, and spots automated mail", () => {
    const s = summarizeThread(
      { messages: [{ internalDate: "1", labelIds: ["INBOX"], snippet: "hi", payload: { headers: [{ name: "From", value: '"Dee, Ops" <no-reply@ops.io>' }, { name: "Subject", value: "RE: Fwd: Invoice" }] } }] },
      ME,
    )!;
    expect(s).toMatchObject({ subject: "Invoice", lastFrom: "Dee, Ops", automated: true, lastIsMine: false });
  });
});
