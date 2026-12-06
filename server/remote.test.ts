import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { EventEmitter } from "node:events";
import { generateKeyPairSync, sign } from "node:crypto";
import { cliEnv, createRemoteAccess, teamUrl } from "./remote";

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
    tailscalePaths: [],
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
  app.get("/api/remote-access", async (_req, res) => res.json(await remote.status(res)));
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
    expect((await r.json()).viewer).toEqual({ remote: false, email: null, via: null });
  });

  it("lets a verified Cloudflare Access sign-in through, by header or cookie", async () => {
    await serve();
    let r = await fetch(`${base}/api/data`, { headers: viaCloudflare({ "cf-access-jwt-assertion": good() }) });
    expect(r.status).toBe(200);
    expect((await r.json()).viewer).toEqual({ remote: true, email: "me@example.com", via: "cloudflare" });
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

  it("starts cloudflared with the token in its environment (not its arguments) and reports when connected", async () => {
    const s = fakeSpawn();
    const remote = createRemoteAccess({ env: { ...env, CLOUDFLARE_TUNNEL_HOSTNAME: "https://dash.example.com/" }, spawnImpl: s.impl, cloudflaredPaths: [process.execPath], tailscalePaths: [], log: () => {} });
    remote.start();
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].args).toEqual(["tunnel", "--no-autoupdate", "run"]);
    expect(s.calls[0].args.join(" ")).not.toContain("tok");
    expect(s.calls[0].env.TUNNEL_TOKEN).toBe("tok");
    expect((await remote.status()).state).toBe("starting");
    s.procs[0].stderr.emit("data", Buffer.from("2026-12-01T00:00:00Z INF Registered tunnel connection connIndex=0"));
    expect(await remote.status()).toMatchObject({ state: "connected", hostname: "dash.example.com", protected: true, error: null });
    remote.stop();
    expect(s.procs[0].killed).toBe(true);
  });

  it("won't open a tunnel until Cloudflare Access is configured", async () => {
    const s = fakeSpawn();
    const remote = createRemoteAccess({ env: { CLOUDFLARE_TUNNEL_TOKEN: "tok" }, spawnImpl: s.impl, cloudflaredPaths: [process.execPath], tailscalePaths: [], log: () => {} });
    remote.start();
    expect(s.calls).toHaveLength(0);
    expect((await remote.status()).state).toBe("needs-access");
  });

  it("says when cloudflared isn't installed, and stays off when not configured", async () => {
    const missing = createRemoteAccess({ env, cloudflaredPaths: ["/nope/cloudflared"], tailscalePaths: [], log: () => {} });
    missing.start();
    expect(await missing.status()).toMatchObject({ state: "missing-cloudflared", error: expect.stringMatching(/brew install cloudflared/) });
    const off = createRemoteAccess({ env: {}, tailscalePaths: [], log: () => {} });
    off.start();
    expect(await off.status()).toMatchObject({ configured: false, state: "off" });
  });
});

describe("Tailscale", () => {
  const raw = (path: string, headers: Record<string, string>) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      // fetch() won't let us set Host, so use node:http directly.
      import("node:http").then(({ request }) => {
        const u = new URL(base + path);
        const r = request({ host: u.hostname, port: u.port, path, headers }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode!, body }));
        });
        r.on("error", reject);
        r.end();
      });
    });

  it("lets devices signed in to your tailnet through, and knows who they are", async () => {
    await serve({});
    const r = await raw("/api/data", { host: "my-mac.tail1234.ts.net", "tailscale-user-login": "me@example.com", "tailscale-user-name": "Me" });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body).viewer).toEqual({ remote: true, email: "me@example.com", via: "tailscale" });
  });

  it("refuses Funnel (public) requests even with an identity, and unknown hosts without one", async () => {
    await serve({});
    for (const headers of <Record<string, string>[]>[
      { host: "my-mac.tail1234.ts.net", "tailscale-funnel-request": "?1" },
      { host: "my-mac.tail1234.ts.net", "tailscale-funnel-request": "?1", "tailscale-user-login": "me@example.com" },
      { host: "my-mac.tail1234.ts.net" }, // no identity: e.g. a tagged device or Funnel without the marker
      { host: "evil.example.com" }, // DNS rebinding
    ]) {
      const r = await raw("/api/data", headers);
      expect(r.status, JSON.stringify(headers)).toBe(403);
      expect(r.body).not.toContain("your data");
    }
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) expect((await raw("/api/data", { host })).status).toBe(200);
  });

  it("finds the private link that `tailscale serve` set up for the dashboard", async () => {
    const outputs: Record<string, string> = {
      status: JSON.stringify({ BackendState: "Running", Self: { DNSName: "my-mac.tail1234.ts.net." } }),
      serve: JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { "my-mac.tail1234.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } } }),
    };
    const remote = createRemoteAccess({ env: {}, log: () => {}, tailscalePaths: [process.execPath], execImpl: async (_b, args) => outputs[args[0]] });
    expect((await remote.status()).tailscale).toEqual({ installed: true, cli: process.execPath, loggedIn: true, url: "https://my-mac.tail1234.ts.net", funnel: false });

    outputs.serve = JSON.stringify({ ...JSON.parse(outputs.serve), AllowFunnel: { "my-mac.tail1234.ts.net:443": true } });
    const withFunnel = createRemoteAccess({ env: {}, log: () => {}, tailscalePaths: [process.execPath], execImpl: async (_b, args) => outputs[args[0]] });
    expect((await withFunnel.status()).tailscale.funnel).toBe(true);

    const signedOut = createRemoteAccess({ env: {}, log: () => {}, tailscalePaths: [process.execPath], execImpl: async (_b, args) => (args[0] === "status" ? JSON.stringify({ BackendState: "NeedsLogin" }) : "No serve config") });
    expect((await signedOut.status()).tailscale).toMatchObject({ installed: true, loggedIn: false, url: null });
  });
});

describe("Tailscale check stays out of the way", () => {
  it("runs tailscale as a command, not as the Tailscale app (which asked for the Mac password), and passes on no secrets", () => {
    const env = cliEnv({ HOME: "/Users/x", USER: "x", PATH: "/opt/evil:/usr/bin", __CFBundleIdentifier: "dev.adhd-dashboard.menubar", XPC_SERVICE_NAME: "application.dev.adhd-dashboard", CLOUDFLARE_TUNNEL_TOKEN: "secret" });
    expect(env).toEqual({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TERM: "dumb", HOME: "/Users/x", USER: "x" });
  });

  it("checks at most every 5 minutes, one at a time, and keeps the last good link when a check fails", async () => {
    let t = 0, calls = 0, fail = false;
    const outputs: Record<string, string> = {
      status: JSON.stringify({ BackendState: "Running" }),
      serve: JSON.stringify({ Web: { "mac.tail1.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } } }),
    };
    const remote = createRemoteAccess({ env: {}, log: () => {}, now: () => t, tailscalePaths: [process.execPath],
      execImpl: async (_b, args) => { calls++; if (fail) throw new Error("timeout"); return outputs[args[0]]; } });
    const [a, b] = await Promise.all([remote.status(), remote.status()]);
    expect(a.tailscale.url).toBe("https://mac.tail1.ts.net");
    expect(b.tailscale.url).toBe("https://mac.tail1.ts.net");
    expect(calls).toBe(2); // one check (status + serve), shared by both requests
    t += 60_000;
    await remote.status();
    expect(calls).toBe(2); // within 5 minutes: no new check
    t += 300_000;
    fail = true;
    expect((await remote.status()).tailscale).toMatchObject({ loggedIn: true, url: "https://mac.tail1.ts.net" });
    expect(calls).toBe(3);
  });
});
