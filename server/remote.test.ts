import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { EventEmitter } from "node:events";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRemoteAccess, teamUrl } from "./remote";

const TEAM = "https://myteam.cloudflareaccess.com";
const AUD = "aud-tag-123";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey: otherKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>, key = privateKey, kid = "k1") {
  const head = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64(claims)}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}
const NOW = 1_800_000_000_000;
const good = (over: Record<string, unknown> = {}) =>
  jwt({ aud: [AUD], iss: TEAM, email: "me@example.com", exp: NOW / 1000 + 600, iat: NOW / 1000, ...over });

let server: Server;
let base: string;
let certFetches: number;
const env = { CLOUDFLARE_TUNNEL_TOKEN: "tok", CLOUDFLARE_ACCESS_TEAM: "myteam", CLOUDFLARE_ACCESS_AUD: AUD };

function serve(envOverride: Record<string, string | undefined> = env) {
  const remote = createRemoteAccess({
    env: envOverride as NodeJS.ProcessEnv,
    now: () => NOW,
    log: () => {},
    fetch: (async (url: string) => {
      certFetches++;
      expect(url).toBe(`${TEAM}/cdn-cgi/access/certs`);
      return new Response(JSON.stringify({ keys: [jwk] }));
    }) as typeof fetch,
  });
  const app = express();
  app.use(remote.gate);
  app.get("/api/data", (_req, res) => res.json({ secret: "your data", viewer: res.locals.viewer }));
  app.post("/api/integrations/gmail/connect", (_req, res) => res.json({ authUrl: "x" }));
  app.get("/api/remote-access", (_req, res) => res.json(remote.status(res)));
  return new Promise<void>((r) => {
    server = app.listen(0, "127.0.0.1", () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      r();
    });
  });
}
const viaCloudflare = (extra: Record<string, string> = {}) => ({ "cf-connecting-ip": "203.0.113.9", "cf-ray": "abc-LHR", ...extra });

beforeEach(() => {
  certFetches = 0;
});
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

describe("remote access gate", () => {
  it("normalizes the team name to its Access URL", () => {
    expect(teamUrl("myteam")).toBe(TEAM);
    expect(teamUrl("myteam.cloudflareaccess.com")).toBe(TEAM);
    expect(teamUrl("https://myteam.cloudflareaccess.com/")).toBe(TEAM);
  });

  it("leaves requests on the Mac itself alone", async () => {
    await serve();
    const r = await fetch(`${base}/api/data`);
    expect(r.status).toBe(200);
    expect((await r.json()).viewer).toEqual({ remote: false, email: null });
  });

  it("lets a verified Cloudflare Access sign-in through, by header or cookie", async () => {
    await serve();
    let r = await fetch(`${base}/api/data`, { headers: viaCloudflare({ "cf-access-jwt-assertion": good() }) });
    expect(r.status).toBe(200);
    expect((await r.json()).viewer).toEqual({ remote: true, email: "me@example.com" });
    r = await fetch(`${base}/api/data`, { headers: viaCloudflare({ cookie: `other=1; CF_Authorization=${good()}` }) });
    expect(r.status).toBe(200);
    expect(certFetches).toBe(1); // keys are cached
  });

  it("refuses remote requests without a valid sign-in", async () => {
    await serve();
    const cases = [
      undefined, // no token at all
      "not.a.jwt",
      good({ aud: ["someone-elses-app"] }),
      good({ iss: "https://evil.cloudflareaccess.com" }),
      good({ exp: NOW / 1000 - 1 }),
      jwt({ aud: [AUD], iss: TEAM, exp: NOW / 1000 + 600 }, otherKey), // forged signature
      jwt({ aud: [AUD], iss: TEAM, exp: NOW / 1000 + 600 }, privateKey, "unknown-kid"),
    ];
    for (const token of cases) {
      const r = await fetch(`${base}/api/data`, { headers: viaCloudflare(token ? { "cf-access-jwt-assertion": token } : {}) });
      expect(r.status, String(token)).toBe(403);
      expect(await r.text()).not.toContain("your data");
    }
  });

  it("refuses everything remote when Access isn't configured, even with the tunnel set up", async () => {
    await serve({ CLOUDFLARE_TUNNEL_TOKEN: "tok" });
    const r = await fetch(`${base}/api/data`, { headers: viaCloudflare({ "cf-access-jwt-assertion": good() }) });
    expect(r.status).toBe(403);
    const s = await (await fetch(`${base}/api/remote-access`)).json();
    expect(s).toMatchObject({ configured: true, protected: false, state: "needs-access" });
  });

  it("explains that accounts are connected from the Mac", async () => {
    await serve();
    const r = await fetch(`${base}/api/integrations/gmail/connect`, { method: "POST", headers: viaCloudflare({ "cf-access-jwt-assertion": good() }) });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/from the dashboard on your Mac/);
    expect((await fetch(`${base}/api/integrations/gmail/connect`, { method: "POST" })).status).toBe(200); // locally: fine
  });
});

describe("tunnel process", () => {
  function fakeSpawn() {
    const calls: { bin: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const procs: (EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => void; killed?: boolean })[] = [];
    const impl = ((bin: string, args: string[], o: { env: NodeJS.ProcessEnv }) => {
      calls.push({ bin, args, env: o.env });
      const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { p.killed = true; } }) as (typeof procs)[number];
      procs.push(p);
      return p;
    }) as never;
    return { impl, calls, procs };
  }

  it("starts cloudflared with the token in its environment (not its arguments) and reports when connected", () => {
    const s = fakeSpawn();
    const remote = createRemoteAccess({ env: { ...env, CLOUDFLARE_TUNNEL_HOSTNAME: "https://dash.example.com/" }, spawnImpl: s.impl, cloudflaredPaths: [process.execPath], log: () => {} });
    remote.start();
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].args).toEqual(["tunnel", "--no-autoupdate", "run"]);
    expect(s.calls[0].args.join(" ")).not.toContain("tok");
    expect(s.calls[0].env.TUNNEL_TOKEN).toBe("tok");
    expect(remote.status().state).toBe("starting");
    s.procs[0].stderr.emit("data", Buffer.from("2026-12-01T00:00:00Z INF Registered tunnel connection connIndex=0"));
    expect(remote.status()).toMatchObject({ state: "connected", hostname: "dash.example.com", protected: true, error: null });
    remote.stop();
    expect(s.procs[0].killed).toBe(true);
  });

  it("won't open a tunnel until Cloudflare Access is configured", () => {
    const s = fakeSpawn();
    const remote = createRemoteAccess({ env: { CLOUDFLARE_TUNNEL_TOKEN: "tok" }, spawnImpl: s.impl, cloudflaredPaths: [process.execPath], log: () => {} });
    remote.start();
    expect(s.calls).toHaveLength(0);
    expect(remote.status().state).toBe("needs-access");
  });

  it("says when cloudflared isn't installed, and stays off when not configured", () => {
    const missing = createRemoteAccess({ env, cloudflaredPaths: ["/nope/cloudflared"], log: () => {} });
    missing.start();
    expect(missing.status()).toMatchObject({ state: "missing-cloudflared", error: expect.stringMatching(/brew install cloudflared/) });
    const off = createRemoteAccess({ env: {}, log: () => {} });
    off.start();
    expect(off.status()).toMatchObject({ configured: false, state: "off" });
  });
});
