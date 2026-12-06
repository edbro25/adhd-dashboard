// Remote access: reach the dashboard on your Mac from anywhere. Two supported ways (docs/REMOTE_ACCESS.md):
//  - Tailscale Serve (free, no domain): only devices signed in to your tailnet can reach https://<mac>.<tailnet>.ts.net.
//    Tailscale stamps each proxied request with the signed-in user (Tailscale-User-Login); we require that stamp, and refuse
//    Tailscale Funnel (which would make the address public) outright.
//  - Cloudflare Tunnel + Cloudflare Access, described below.
//
// Anything that reaches the server under a name other than localhost/127.0.0.1 without one of those proofs is refused,
// which also blocks DNS-rebinding tricks from web pages.
//
// The server still only listens on 127.0.0.1. `cloudflared` (started here when configured) opens an outbound connection to
// Cloudflare, and Cloudflare forwards requests for your hostname to it. Cloudflare Access asks for your login first.
//
// Defense in depth: every request that arrives through Cloudflare (it carries a `cf-connecting-ip` header, which Cloudflare
// always sets) must also present a valid Cloudflare Access token, verified here against your team's public keys. So if the
// Access policy were ever removed or misconfigured, your data still isn't served. Local requests are unaffected.
import { execFile, spawn, type ChildProcess } from "node:child_process";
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
  viewer: Viewer;
  tailscale: TailscaleStatus;
}

export interface Viewer {
  remote: boolean;
  email: string | null;
  via: "cloudflare" | "tailscale" | null;
}

export interface TailscaleStatus {
  installed: boolean;
  /** Path of the tailscale command line tool, for the one-time `serve` command. */
  cli: string | null;
  loggedIn: boolean;
  /** https://<mac>.<tailnet>.ts.net when `tailscale serve` points at the dashboard. */
  url: string | null;
  /** Tailscale Funnel is on for that address (public): the app refuses those requests, but it should be turned off. */
  funnel: boolean;
}

interface Options {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  now?: () => number;
  /** Where to look for the cloudflared binary (first that exists wins). */
  cloudflaredPaths?: string[];
  spawnImpl?: typeof spawn;
  log?: (msg: string) => void;
  /** Where to look for the tailscale CLI, and how to run it (tests fake it). */
  tailscalePaths?: string[];
  execImpl?: (bin: string, args: string[]) => Promise<string>;
  /** Port the dashboard is served on (what `tailscale serve` should point at). */
  port?: number;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;
/**
 * The environment for the tailscale command. On macOS the CLI is the Tailscale app's own binary, and it only acts as a
 * command when it sees a terminal (TERM or SHLVL). The Mac app starts this server without one, so each status check
 * launched the Tailscale app instead: that hung the check, and when Tailscale had an update waiting, it asked for the
 * Mac password every time. So: say it's a terminal, and pass on nothing of ours beyond the basics.
 */
export function cliEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const keep = ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR"] as const;
  const out: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TERM: "dumb" };
  for (const k of keep) if (env[k]) out[k] = env[k];
  return out;
}
const run = (bin: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(bin, args, { timeout: 4000, maxBuffer: 4 << 20, env: cliEnv() }, (err, stdout) => (err ? reject(err) : resolve(String(stdout)))),
  );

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

  const seenTailscale = new Set<string>();

  /** Express middleware: local requests pass; remote ones only with a verified Tailscale or Cloudflare Access identity. */
  async function gate(req: Request, res: Response, next: NextFunction) {
    const deny = (msg: string) => void res.status(403).type("text").send(msg);
    const viaCloudflare = req.headers["cf-connecting-ip"] !== undefined || req.headers["cf-ray"] !== undefined;
    const tsLogin = req.headers["tailscale-user-login"];
    const host = String(req.headers.host ?? "");
    let viewer: Viewer = { remote: false, email: null, via: null };

    if (req.headers["tailscale-funnel-request"] !== undefined) {
      log(`refused a Tailscale Funnel request for ${host}`);
      return deny("Tailscale Funnel makes this address public, so it's refused. Use `tailscale serve` (private to your devices) instead.");
    }
    if (viaCloudflare) {
      if (!isProtected) return deny("Remote access is turned off: Cloudflare Access isn't configured on this Mac (see docs/REMOTE_ACCESS.md).");
      const jwt = (req.headers["cf-access-jwt-assertion"] as string | undefined) ?? cookie(req, "CF_Authorization");
      if (!jwt) return deny("Not signed in through Cloudflare Access.");
      try {
        viewer = { remote: true, email: await verifyAccessToken(jwt), via: "cloudflare" };
      } catch (e) {
        log(`rejected a remote request: ${(e as Error).message}`);
        return deny("Your Cloudflare Access sign-in couldn't be verified. Reload to sign in again.");
      }
    } else if (typeof tsLogin === "string" && tsLogin) {
      // Set by `tailscale serve` for devices signed in to your tailnet (it can't be sent by anyone outside it).
      viewer = { remote: true, email: tsLogin, via: "tailscale" };
      if (!seenTailscale.has(tsLogin)) {
        seenTailscale.add(tsLogin);
        log(`Tailscale device signed in as ${tsLogin} (host ${host})`);
      }
    } else if (!LOCAL_HOST.test(host)) {
      log(`refused a request for unknown host "${host.slice(0, 80)}"`);
      return deny("This address isn't allowed. Open the dashboard at http://localhost:3000 on your Mac, or through Tailscale.");
    }
    res.locals.viewer = viewer;
    // Account connections use a loopback OAuth redirect (127.0.0.1), which only works on the Mac itself.
    if (viewer.remote && /^\/api\/integrations\/[^/]+\/(connect|callback)/.test(req.path)) {
      res.status(400).json({ error: "Connect accounts from the dashboard on your Mac. Everything else works remotely." });
      return;
    }
    next();
  }

  // --- Tailscale detection (for Settings) ---------------------------------------------------------------------------
  // Checked at most every 5 minutes (a minute after a failure), one check at a time, so opening the panel or Settings
  // doesn't start the tailscale command again and again.
  let tsCache: { at: number; ok: boolean; value: TailscaleStatus } | null = null;
  let tsLastGood: TailscaleStatus | null = null;
  let tsInflight: Promise<TailscaleStatus> | null = null;
  function tailscale(): Promise<TailscaleStatus> {
    if (tsCache && now() - tsCache.at < (tsCache.ok ? 300_000 : 60_000)) return Promise.resolve(tsCache.value);
    return (tsInflight ??= checkTailscale().finally(() => (tsInflight = null)));
  }
  async function checkTailscale(): Promise<TailscaleStatus> {
    const paths = opts.tailscalePaths ?? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"];
    const cli = paths.find((p) => fs.existsSync(p)) ?? null;
    const exec = opts.execImpl ?? run;
    const value: TailscaleStatus = { installed: !!cli, cli, loggedIn: false, url: null, funnel: false };
    let ok = !cli;
    if (cli) {
      try {
        const st = JSON.parse(await exec(cli, ["status", "--json"]));
        value.loggedIn = st.BackendState === "Running";
        const serve = JSON.parse((await exec(cli, ["serve", "status", "--json"])).trim() || "{}");
        const port = opts.port ?? 3000;
        for (const [hostPort, cfg] of Object.entries<any>(serve.Web ?? {})) {
          const proxies = Object.values<any>(cfg.Handlers ?? {}).map((h) => String(h.Proxy ?? ""));
          if (proxies.some((p) => new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}/?$`).test(p) || p === String(port))) {
            value.url = `https://${hostPort.replace(/:443$/, "")}`;
            value.funnel = !!serve.AllowFunnel?.[hostPort];
          }
        }
        ok = true;
      } catch {
        // Timed out or failed: keep showing the last good answer rather than flipping the phone link off.
        if (tsLastGood) {
          tsCache = { at: now(), ok: false, value: tsLastGood };
          return tsLastGood;
        }
      }
    }
    if (ok) tsLastGood = value;
    tsCache = { at: now(), ok, value };
    return value;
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

  async function status(res?: Response): Promise<RemoteStatus> {
    return {
      configured: !!token,
      protected: isProtected,
      state,
      hostname,
      error,
      viewer: (res?.locals.viewer as Viewer) ?? { remote: false, email: null, via: null },
      tailscale: await tailscale(),
    };
  }

  return { gate, start, stop, status, verifyAccessToken };
}

export type RemoteAccess = ReturnType<typeof createRemoteAccess>;
