// Remote access: reach the dashboard on your Mac from anywhere, through a Cloudflare Tunnel guarded by Cloudflare Access.
//
// The server still only listens on 127.0.0.1. `cloudflared` (started here when configured) opens an outbound connection to
// Cloudflare, and Cloudflare forwards requests for your hostname to it. Cloudflare Access asks for your login first.
//
// Defense in depth: every request that arrives through Cloudflare (it carries a `cf-connecting-ip` header, which Cloudflare
// always sets) must also present a valid Cloudflare Access token, verified here against your team's public keys. So if the
// Access policy were ever removed or misconfigured, your data still isn't served. Local requests are unaffected.
import { spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import fs from "node:fs";
import type { NextFunction, Request, Response } from "express";

export type TunnelState = "off" | "needs-access" | "missing-cloudflared" | "starting" | "connected" | "error";

export interface RemoteStatus {
  /** Remote access is set up in .env (tunnel token present). */
  configured: boolean;
  /** Cloudflare Access team + audience are set, so remote requests can be verified. */
  protected: boolean;
  state: TunnelState;
  hostname: string | null;
  error: string | null;
  /** Who is looking at this page right now. */
  viewer: { remote: boolean; email: string | null };
}

interface Options {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  now?: () => number;
  /** Where to look for the cloudflared binary (first that exists wins). */
  cloudflaredPaths?: string[];
  spawnImpl?: typeof spawn;
  log?: (msg: string) => void;
}

const b64json = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

/** "myteam", "myteam.cloudflareaccess.com" or "https://myteam.cloudflareaccess.com/" → "https://myteam.cloudflareaccess.com" */
export function teamUrl(team: string): string {
  const host = team.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return `https://${host.includes(".") ? host : `${host}.cloudflareaccess.com`}`;
}

export function createRemoteAccess(opts: Options = {}) {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((m: string) => console.log(`[remote] ${m}`));
  const token = env.CLOUDFLARE_TUNNEL_TOKEN?.trim() || null;
  const team = env.CLOUDFLARE_ACCESS_TEAM?.trim() ? teamUrl(env.CLOUDFLARE_ACCESS_TEAM) : null;
  const aud = env.CLOUDFLARE_ACCESS_AUD?.trim() || null;
  const hostname = env.CLOUDFLARE_TUNNEL_HOSTNAME?.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;
  const isProtected = !!(team && aud);

  let state: TunnelState = !token ? "off" : !isProtected ? "needs-access" : "starting";
  let error: string | null = null;
  let child: ChildProcess | null = null;
  let stopped = false;
  let restarts = 0;

  // --- token verification -------------------------------------------------------------------------------------------
  let keys: { at: number; byKid: Map<string, JsonWebKey> } | null = null;
  async function loadKeys(force = false) {
    if (keys && !force && now() - keys.at < 3600_000) return keys.byKid;
    if (keys && force && now() - keys.at < 60_000) return keys.byKid; // unknown kid: refetch at most once a minute
    const res = await doFetch(`${team}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`Couldn't load Cloudflare Access keys (${res.status})`);
    const body = (await res.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
    keys = { at: now(), byKid: new Map((body.keys ?? []).filter((k) => k.kid).map((k) => [k.kid!, k])) };
    return keys.byKid;
  }

  /** Returns the signed-in email, or throws with the reason the token isn't acceptable. */
  async function verifyAccessToken(jwt: string): Promise<string | null> {
    const parts = jwt.split(".");
    if (parts.length !== 3) throw new Error("malformed token");
    const header = b64json(parts[0]);
    const claims = b64json(parts[1]);
    if (header.alg !== "RS256") throw new Error("unexpected algorithm");
    let jwk = (await loadKeys()).get(header.kid);
    if (!jwk) jwk = (await loadKeys(true)).get(header.kid);
    if (!jwk) throw new Error("unknown signing key");
    const ok = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"));
    if (!ok) throw new Error("bad signature");
    const audList = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audList.includes(aud)) throw new Error("wrong audience");
    if (claims.iss !== team) throw new Error("wrong issuer");
    const t = now() / 1000;
    if (typeof claims.exp !== "number" || claims.exp < t) throw new Error("expired");
    if (typeof claims.nbf === "number" && claims.nbf > t + 60) throw new Error("not valid yet");
    return typeof claims.email === "string" ? claims.email : null;
  }

  const cookie = (req: Request, name: string) =>
    (req.headers.cookie ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;

  /** Express middleware: lets local requests through; remote ones only with a valid Cloudflare Access token. */
  async function gate(req: Request, res: Response, next: NextFunction) {
    const remote = req.headers["cf-connecting-ip"] !== undefined || req.headers["cf-ray"] !== undefined;
    res.locals.viewer = { remote, email: null };
    if (!remote) return next();
    if (!isProtected) {
      res.status(403).type("text").send("Remote access is turned off: Cloudflare Access isn't configured on this Mac (see docs/REMOTE_ACCESS.md).");
      return;
    }
    const jwt = (req.headers["cf-access-jwt-assertion"] as string | undefined) ?? cookie(req, "CF_Authorization");
    if (!jwt) {
      res.status(403).type("text").send("Not signed in through Cloudflare Access.");
      return;
    }
    try {
      res.locals.viewer = { remote, email: await verifyAccessToken(jwt) };
    } catch (e) {
      log(`rejected a remote request: ${(e as Error).message}`);
      res.status(403).type("text").send("Your Cloudflare Access sign-in couldn't be verified. Reload to sign in again.");
      return;
    }
    // Account connections use a loopback OAuth redirect (127.0.0.1), which only works on the Mac itself.
    if (/^\/api\/integrations\/[^/]+\/(connect|callback)/.test(req.path)) {
      res.status(400).json({ error: "Connect accounts from the dashboard on your Mac. Everything else works remotely." });
      return;
    }
    next();
  }

  // --- tunnel process -----------------------------------------------------------------------------------------------
  function findCloudflared() {
    const paths = opts.cloudflaredPaths ?? ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared", ...(env.PATH ?? "").split(":").map((d) => `${d}/cloudflared`)];
    return paths.find((p) => p && fs.existsSync(p)) ?? null;
  }

  function start() {
    if (!token) return;
    if (!isProtected) {
      log("tunnel not started: set CLOUDFLARE_ACCESS_TEAM and CLOUDFLARE_ACCESS_AUD first, so nobody but you can get in");
      return;
    }
    const bin = findCloudflared();
    if (!bin) {
      state = "missing-cloudflared";
      error = "cloudflared isn't installed (brew install cloudflared)";
      log(error);
      return;
    }
    state = "starting";
    // The token goes through the environment (cloudflared reads TUNNEL_TOKEN), so it never shows up in `ps`.
    const proc = (opts.spawnImpl ?? spawn)(bin, ["tunnel", "--no-autoupdate", "run"], {
      env: { ...env, TUNNEL_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;
    const onOutput = (buf: Buffer) => {
      const text = buf.toString();
      if (/Registered tunnel connection/i.test(text)) {
        if (state !== "connected") log("tunnel connected");
        state = "connected";
        error = null;
        restarts = 0;
      }
      const err = text.match(/ERR (.+)/);
      if (err && state !== "connected") error = err[1].slice(0, 200);
    };
    proc.stdout?.on("data", onOutput);
    proc.stderr?.on("data", onOutput);
    proc.on("exit", (code) => {
      child = null;
      if (stopped) return;
      state = "error";
      error = error ?? `cloudflared exited (${code})`;
      const delay = Math.min(60_000, 2000 * 2 ** restarts++);
      log(`${error}; retrying in ${Math.round(delay / 1000)}s`);
      setTimeout(() => !stopped && start(), delay).unref();
    });
  }

  function stop() {
    stopped = true;
    child?.kill("SIGTERM");
  }

  function status(res?: Response): RemoteStatus {
    return {
      configured: !!token,
      protected: isProtected,
      state,
      hostname,
      error,
      viewer: (res?.locals.viewer as RemoteStatus["viewer"]) ?? { remote: false, email: null },
    };
  }

  return { gate, start, stop, status, verifyAccessToken };
}

export type RemoteAccess = ReturnType<typeof createRemoteAccess>;
