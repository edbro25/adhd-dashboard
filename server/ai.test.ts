import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { createProject, createTask } from "./repo";

const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789-WXYZ";

// ---------- a fake Claude API, reached through the real Anthropic SDK via its `fetch` option ----------
function fakeClaude() {
  const requests: { url: string; headers: Record<string, string>; body: any }[] = [];
  const state = {
    rejectKey: false,
    refuse: false,
    reply: null as unknown,
    usage: { input_tokens: 3000, output_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_1" } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ url, headers, body });
    if (state.rejectKey) return json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
    if (url.includes("/v1/models/")) return json(200, { id: "claude-opus-5-5", type: "model", display_name: "Claude Opus 5.5", created_at: "2026-01-01T00:00:00Z" });
    if (url.includes("/v1/messages")) {
      if (state.refuse)
        return json(200, { id: "msg_r", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: "refusal", stop_sequence: null, stop_details: { type: "refusal", category: null, explanation: null }, usage: state.usage });
      return json(200, { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(state.reply) }], stop_reason: "end_turn", stop_sequence: null, usage: state.usage });
    }
    return json(404, { type: "error", error: { type: "not_found_error", message: "nope" } });
  }) as typeof fetch;
  return { fetchImpl, state, requests };
}

let db: DB, server: Server, baseUrl: string, claude: ReturnType<typeof fakeClaude>;
async function api(path: string, init?: RequestInit & { json?: unknown }) {
  const r = await fetch(`${baseUrl}/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, text };
}
const connect = (token = KEY) => api("/integrations/claude/connect", { method: "POST", json: { token } });
const messageCalls = () => claude.requests.filter((r) => r.url.includes("/v1/messages"));

beforeEach(() => {
  db = openDb(":memory:");
  claude = fakeClaude();
  const spat = createProject(db, { name: "SPAT" });
  createProject(db, { name: "Walmart" });
  createTask(db, { projectId: spat.id, title: "Fix the secret-tile-loader bug" });
  db.prepare("INSERT INTO email_threads (id, account_id, thread_id, subject, last_at, last_from, in_inbox, starred, synced_at) VALUES ('a|t', 'a', 't', 'Confidential pricing', ?, 'Jane', 1, 1, 0)").run(Date.now());
  db.prepare("INSERT INTO integrations (id, enabled, status, config) VALUES ('gmail', 1, 'connected', '{\"accounts\":[{\"id\":\"a\",\"email\":\"a@x.com\"}]}')").run();
  const app = express();
  app.use("/api", apiRouter(db, { fetch: claude.fetchImpl, env: {} }));
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => (server.close(() => r()), server.closeAllConnections())));

describe("AI assistant: connecting", () => {
  it("needs a key before it does anything", async () => {
    const r = await api("/ai/briefing", { method: "POST" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/add your Claude API key/);
    expect(claude.requests).toEqual([]);
  });

  it("checks the key without spending tokens, and never shows it again", async () => {
    expect((await connect("hunter2")).body.error).toMatch(/doesn't look like a Claude API key/);
    claude.state.rejectKey = true;
    expect((await connect()).body.error).toMatch(/rejected the API key/);
    claude.state.rejectKey = false;
    expect((await connect()).status).toBe(200);
    expect(claude.requests.every((r) => !r.url.includes("/v1/messages"))).toBe(true); // validation is a free models lookup
    const info = (await api("/integrations")).body.find((i: any) => i.id === "claude");
    expect(info).toMatchObject({ status: "connected", account: "API key …WXYZ" });
    const everything = (await api("/integrations")).text + (await api("/dashboard")).text + (await api("/ai/preview")).text;
    expect(everything).not.toContain(KEY);
  });
});

describe("AI assistant: what gets sent", () => {
  it("email subjects are off by default; turning a source off removes it from the payload", async () => {
    await connect();
    let p = (await api("/ai/preview")).text;
    expect(p).not.toContain("Confidential pricing");
    expect(p).toContain("Fix the secret-tile-loader bug");

    await api("/integrations/claude", { method: "PATCH", json: { sources: { email: true, tasks: false } } });
    p = (await api("/ai/preview")).text;
    expect(p).toContain("Confidential pricing");
    expect(p).not.toContain("Fix the secret-tile-loader bug");
  });

  it("sends exactly the previewed data, with the right model and request shape", async () => {
    await connect();
    claude.state.reply = { greeting: "Morning!", summary: "Two blocks.", blocks: [], headsUp: [] };
    const preview = (await api("/ai/preview")).body;
    expect((await api("/ai/briefing", { method: "POST" })).status).toBe(200);
    const req = messageCalls()[0];
    expect(req.body.model).toBe("claude-opus-5-5");
    expect(req.body.fallbacks).toBe("default");
    expect(req.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(req.body.output_config.effort).toBe("medium");
    expect(req.body.output_config.format.type).toBe("json_schema");
    expect(req.body).not.toHaveProperty("temperature");
    expect(req.body).not.toHaveProperty("thinking");
    expect(req.headers["authorization"] ?? req.headers["x-api-key"]).toContain(KEY); // the SDK authenticates with the saved key
    const sent = JSON.parse(req.body.messages[0].content.split("<dashboard_data>\n")[1].split("\n</dashboard_data>")[0]);
    expect({ ...sent, now: null }).toEqual({ ...preview, now: null });
  });

  it("speaks as your assistant, in its personality, and uses your name (shown in the preview too)", async () => {
    await connect();
    expect((await api("/settings", { method: "PATCH", json: { profile: { name: "Ed", assistantName: "Pip", assistantEmoji: "🦊", personality: "witty" } } })).status).toBe(200);
    claude.state.reply = { greeting: "Evening, Ed.", summary: "Two blocks.", blocks: [], headsUp: [] };
    expect((await api("/ai/preview")).body.userName).toBe("Ed");
    expect((await api("/ai/briefing", { method: "POST" })).status).toBe(200);
    const system = messageCalls()[0].body.system as string;
    expect(system).toContain("planning assistant"); // the base instructions stay
    expect(system).toContain("Your name is Pip 🦊.");
    expect(system).toContain("The user's name is Ed");
    expect(system).toMatch(/Dry, playful wit/);
    expect(system).toMatch(/never changes facts, numbers, safety rules or the required output format/);
  });
});

describe("AI assistant: briefing", () => {
  it("keeps only real projects, tidies numbers, saves the result with its cost", async () => {
    await connect();
    claude.state.reply = {
      greeting: "Good morning.",
      summary: "Start with SPAT while you're fresh.",
      blocks: [
        { project: "spat", minutes: 45.4, firstStep: "Open the tile loader and reproduce the bug", why: "Untouched today", startAfter: null },
        { project: "Imaginary Project", minutes: 30, firstStep: "x", why: "y", startAfter: null },
        { project: "Walmart", minutes: 500, firstStep: "Reply to Jane", why: "Waiting on you", startAfter: "soon" },
      ],
      headsUp: ["a", "b", "c", "d"],
    };
    const r = (await api("/ai/briefing", { method: "POST" })).body;
    expect(r.content.blocks).toEqual([
      { projectId: 1, project: "SPAT", minutes: 45, firstStep: "Open the tile loader and reproduce the bug", why: "Untouched today", startAfter: null },
      { projectId: 2, project: "Walmart", minutes: 120, firstStep: "Reply to Jane", why: "Waiting on you", startAfter: null },
    ]);
    expect(r.content.headsUp).toHaveLength(3);
    expect(r).toMatchObject({ model: "claude-opus-5-5", inputTokens: 3000, outputTokens: 800 });
    expect(r.costUsd).toBeCloseTo(0.028, 6); // 3000 × $4/M + 800 × $20/M
    expect((await api("/ai/briefing")).body.id).toBe(r.id); // today's briefing is kept, not regenerated
    const info = (await api("/integrations")).body.find((i: any) => i.id === "claude");
    expect(info.ai.spendThisMonthUsd).toBeCloseTo(0.028, 6);
  });

  it("explains a refusal or a rejected key in plain words", async () => {
    await connect();
    claude.state.refuse = true;
    let r = await api("/ai/briefing", { method: "POST" });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatch(/declined/);
    claude.state.refuse = false;
    claude.state.rejectKey = true;
    r = await api("/ai/briefing", { method: "POST" });
    expect(r.body.error).toMatch(/rejected the API key/);
  });
});

describe("AI assistant: project check-in", () => {
  it("sends only that project's data", async () => {
    await connect();
    claude.state.reply = { status: "On track.", nextAction: "Fix the bug", blockers: [], suggestedMinutes: 40 };
    const r = (await api("/ai/projects/1", { method: "POST" })).body;
    expect(r.content).toEqual({ status: "On track.", nextAction: "Fix the bug", blockers: [], suggestedMinutes: 40 });
    const sent = messageCalls()[0].body.messages[0].content;
    expect(sent).toContain('"SPAT"');
    expect(sent).not.toContain("Walmart");
    expect((await api("/ai/projects/1")).body.id).toBe(r.id);
  });
});
