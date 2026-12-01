import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { createProject } from "./repo";
import { getDashboard } from "./dashboard";
import { DAY_MS, HOUR } from "./time";

const TOKEN = "github_pat_11AAAAAAA0123456789_abcdefghijklmnopqrstuvwxyz";
const TOKEN2 = "github_pat_22BBBBBBB0123456789_abcdefghijklmnopqrstuvwxyz";

// ---------- fake GitHub ----------
function fakeGitHub(now: number) {
  const iso = (t: number) => new Date(t).toISOString();
  const calls: string[] = [];
  const state = {
    revoked: new Set<string>(),
    rateLimited: false,
    users: { [TOKEN]: "EdBro", [TOKEN2]: "work-bot" } as Record<string, string>,
    repos: {
      EdBro: [
        { full_name: "edbro/walmart-agent", private: true, default_branch: "main", pushed_at: iso(now - HOUR), html_url: "https://github.com/edbro/walmart-agent" },
        { full_name: "edbro/spatemo", private: false, default_branch: "main", pushed_at: iso(now - 2 * HOUR), html_url: "https://github.com/edbro/spatemo" },
        { full_name: "edbro/empty-thing", private: false, default_branch: "main", pushed_at: null, html_url: "https://github.com/edbro/empty-thing" },
        { full_name: "acme/coloring-book", private: true, default_branch: "main", pushed_at: iso(now - DAY_MS), html_url: "https://github.com/acme/coloring-book" },
      ],
      "work-bot": [{ full_name: "acme/coloring-book", private: true, default_branch: "main", pushed_at: iso(now - DAY_MS), html_url: "https://github.com/acme/coloring-book" }],
    } as Record<string, any[]>,
    commits: {
      "edbro/walmart-agent": [
        ...Array.from({ length: 130 }, (_, i) => ({ sha: `w${i}`, html_url: `https://github.com/c/w${i}`, author: { login: "EdBro" }, commit: { message: `Commit ${i}\n\nbody`, author: { date: iso(now - i * HOUR) } } })),
      ],
      "edbro/spatemo": [{ sha: "s1", html_url: "u", author: { login: "someone" }, commit: { message: "Fix map", author: { date: iso(now - 10 * DAY_MS) } } }],
      "acme/coloring-book": [{ sha: "c1", html_url: "u", author: null, commit: { message: "Ink pages", author: { name: "Artist", date: iso(now - 2 * HOUR) } } }],
    } as Record<string, any[]>,
    pulls: {
      "edbro/walmart-agent": [
        { number: 7, title: "Add pricing sheet", html_url: "https://github.com/p/7", user: { login: "EdBro" }, state: "open", merged_at: null, updated_at: iso(now - 30 * 60_000), created_at: iso(now - DAY_MS) },
        { number: 6, title: "Vendor API", html_url: "https://github.com/p/6", user: { login: "EdBro" }, state: "closed", merged_at: iso(now - 2 * DAY_MS), updated_at: iso(now - 2 * DAY_MS), created_at: iso(now - 5 * DAY_MS) },
        { number: 1, title: "Ancient", html_url: "u", user: { login: "x" }, state: "closed", merged_at: null, updated_at: iso(now - 90 * DAY_MS), created_at: iso(now - 99 * DAY_MS) },
      ],
    } as Record<string, any[]>,
    issues: {
      "edbro/walmart-agent": [
        { number: 9, title: "Login bug", html_url: "https://github.com/i/9", user: { login: "client" }, state: "open", updated_at: iso(now - 3 * HOUR), created_at: iso(now - 3 * HOUR) },
        { number: 7, title: "Add pricing sheet", pull_request: {}, user: { login: "EdBro" }, state: "open", updated_at: iso(now), created_at: iso(now) },
      ],
    } as Record<string, any[]>,
  };
  const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    const token = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "");
    if (state.rateLimited) return res(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
    const user = state.users[token];
    if (!user || state.revoked.has(token)) return res(401, { message: "Bad credentials" });
    const page = Number(url.searchParams.get("page") ?? 1);
    const per = Number(url.searchParams.get("per_page") ?? 30);
    const pageOf = (items: any[]) => {
      const slice = items.slice((page - 1) * per, page * per);
      return res(200, slice, page * per < items.length ? { link: `<${url.origin}${url.pathname}?page=${page + 1}>; rel="next"` } : {});
    };
    if (url.pathname === "/user") return res(200, { login: user });
    if (url.pathname === "/user/repos") return pageOf(state.repos[user] ?? []);
    const m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/(commits|pulls|issues)$/);
    if (m) {
      const [, repo, kind] = m;
      if (repo === "edbro/empty-thing" && kind === "commits") return res(409, { message: "Git Repository is empty." });
      const since = url.searchParams.get("since") ? Date.parse(url.searchParams.get("since")!) : 0;
      const src = (state as any)[kind][repo] ?? [];
      const items = kind === "pulls" ? src : src.filter((x: any) => Date.parse(x.commit?.author?.date ?? x.updated_at) >= since);
      return pageOf(items);
    }
    return res(404, { message: "Not Found" });
  }) as typeof fetch;
  return { fetchImpl, state, calls };
}

// ---------- harness ----------
let db: DB, server: Server, baseUrl: string, now: number, gh: ReturnType<typeof fakeGitHub>;
async function api(path: string, init?: RequestInit & { json?: unknown }) {
  const r = await fetch(`${baseUrl}/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text && r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null, text };
}
const info = async () => (await api("/integrations")).body.find((i: any) => i.id === "github");
const connect = (token = TOKEN) => api("/integrations/github/connect", { method: "POST", json: { token } });
const dash = () => getDashboard(db, now);
const card = (name: string) => dash().projects.find((p) => p.project.name === name)!;

beforeEach(() => {
  db = openDb(":memory:");
  now = new Date().setHours(15, 0, 0, 0);
  gh = fakeGitHub(now);
  ["SPAT", "Walmart", "Coloring Book"].forEach((name) => createProject(db, { name }));
  const app = express();
  app.use("/api", apiRouter(db, { fetch: gh.fetchImpl, env: {}, now: () => now }));
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => (server.close(() => r()), server.closeAllConnections())));

describe("GitHub integration", () => {
  it("needs no .env setup and validates the pasted token", async () => {
    expect((await info()).missingEnv).toEqual([]);
    expect((await connect("hunter2")).body.error).toMatch(/doesn't look like a GitHub token/);
    gh.state.revoked.add(TOKEN);
    expect((await connect()).body.error).toMatch(/rejected the token/);
    expect((await info()).status).toBe("disconnected");
  });

  it("connects, lists repos, and auto-links them to projects by name", async () => {
    const r = await connect();
    expect(r.body).toEqual({ authUrl: null });
    const i = await info();
    expect(i).toMatchObject({ status: "connected", account: "@EdBro" });
    const repos = i.accounts[0].repos;
    const link = (n: string) => repos.find((x: any) => x.fullName === n);
    expect(link("edbro/walmart-agent")).toMatchObject({ projectId: 2, projectSource: "auto", private: true });
    expect(link("acme/coloring-book")).toMatchObject({ projectId: 3, projectSource: "auto" });
    expect(link("edbro/spatemo").projectId).toBeNull(); // "spatemo" isn't the word "spat"
    expect(link("edbro/empty-thing").projectId).toBeNull();
    // The token never reaches the browser.
    expect((await api("/integrations")).text + (await api("/dashboard")).text).not.toContain("github_pat_");
  });

  it("summarises activity on project cards and in a feed", async () => {
    await connect();
    const w = card("Walmart").dev!;
    expect(w).toMatchObject({ repos: 1, openPrs: 1, openIssues: 1 });
    expect(w.commitsWeek).toBe(130); // paginated past the first 100; all within 7 days (one per hour)
    expect(w.latest).toMatchObject({ kind: "commit", title: "Commit 0", isMine: true });
    expect(card("SPAT").dev).toBeNull(); // no linked repo

    const feed = dash().devActivity;
    expect(feed[0]).toMatchObject({ kind: "commit", repo: "edbro/walmart-agent", projectId: 2 });
    const pr = (await api("/dashboard")).body.devActivity.find((a: any) => a.kind === "pr");
    expect(pr).toMatchObject({ number: 7, state: "open", isMine: true });
    // Merged PR is "merged"; 90-day-old PR is outside the window; PRs aren't double-counted as issues.
    const all = db.prepare("SELECT kind, number, state FROM github_activity WHERE kind != 'commit' ORDER BY kind, number").all();
    expect(all).toEqual([{ kind: "issue", number: 9, state: "open" }, { kind: "pr", number: 6, state: "merged" }, { kind: "pr", number: 7, state: "open" }]);
  });

  it("only syncs activity for linked repos, and manual links stick", async () => {
    await connect();
    expect(gh.calls.some((c) => c.includes("/repos/edbro/spatemo/"))).toBe(false);
    const r = await api("/integrations/github", { method: "PATCH", json: { account: "edbro", repo: "edbro/spatemo", projectId: 1 } });
    expect(r.status).toBe(200);
    expect(card("SPAT").dev).toMatchObject({ repos: 1, commitsWeek: 0 }); // its only commit is 10 days old
    expect(card("SPAT").dev!.latest?.title).toBe("Fix map");

    await api("/integrations/github", { method: "PATCH", json: { account: "edbro", repo: "edbro/walmart-agent", projectId: null } });
    await api("/integrations/github/sync", { method: "POST" });
    expect(card("Walmart").dev).toBeNull(); // unlinked on purpose, not re-matched
    expect(db.prepare("SELECT COUNT(*) c FROM github_activity a JOIN github_repos r ON r.id = a.repo_id WHERE r.full_name = 'edbro/walmart-agent'").get()).toEqual({ c: 0 });
  });

  it("handles empty repositories", async () => {
    await connect();
    const r = await api("/integrations/github", { method: "PATCH", json: { account: "edbro", repo: "edbro/empty-thing", projectId: 1 } });
    expect(r.status).toBe(200);
    expect((await info()).accounts[0].error).toBeNull();
  });

  it("supports two accounts; a repo both can see is synced once", async () => {
    await connect();
    await connect(TOKEN2);
    const i = await info();
    expect(i.accounts.map((a: any) => a.email)).toEqual(["@EdBro", "@work-bot"]);
    expect(card("Coloring Book").dev).toMatchObject({ repos: 1, commitsWeek: 1 });
    expect(db.prepare("SELECT COUNT(*) c FROM github_activity WHERE id LIKE '%coloring-book:commit:c1'").get()).toEqual({ c: 1 });
  });

  it("keeps the other account syncing when one token is revoked, and disconnects per account", async () => {
    await connect();
    await connect(TOKEN2);
    gh.state.revoked.add(TOKEN2);
    expect((await api("/integrations/github/sync", { method: "POST" })).status).toBe(200);
    const i = await info();
    expect(i.accounts.find((a: any) => a.id === "work-bot").error).toMatch(/expired or was revoked/);
    expect(i.accounts.find((a: any) => a.id === "edbro").error).toBeNull();

    const d = await api("/integrations/github/disconnect", { method: "POST", json: { account: "work-bot" } });
    expect(d.body.accounts.map((a: any) => a.id)).toEqual(["edbro"]);
    const all = await api("/integrations/github/disconnect", { method: "POST", json: {} });
    expect(all.body).toMatchObject({ status: "disconnected", accounts: [] });
    expect(db.prepare("SELECT COUNT(*) c FROM github_repos").get()).toEqual({ c: 0 });
    expect(db.prepare("SELECT COUNT(*) c FROM github_activity").get()).toEqual({ c: 0 });
  });

  it("a rate limit doesn't mark the connection as broken", async () => {
    await connect();
    gh.state.rateLimited = true;
    const r = await api("/integrations/github/sync", { method: "POST" });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/rate limit/);
    expect((await info()).status).toBe("connected"); // retries next tick; no "needs attention"
    expect(card("Walmart").dev?.commitsWeek).toBe(130); // last good data kept
  });
});
