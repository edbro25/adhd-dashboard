// Google OAuth 2.0 for installed apps: authorization code + PKCE with a loopback redirect.
// https://developers.google.com/identity/protocols/oauth2/native-app
import crypto from "node:crypto";
import type { Fetch } from "./types";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number; // epoch ms
  scope: string;
}

export class OAuthError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

const b64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Pending authorizations, keyed by `state` (CSRF protection). In memory: a restart just means "click Connect again". */
const pending = new Map<string, { verifier: string; createdAt: number; integrationId: string }>();
const PENDING_TTL = 10 * 60_000;

export function startAuth(opts: { integrationId: string; clientId: string; redirectUri: string; scopes: string[]; now?: number; loginHint?: string }) {
  const now = opts.now ?? Date.now();
  for (const [k, v] of pending) if (now - v.createdAt > PENDING_TTL) pending.delete(k);
  const verifier = b64url(crypto.randomBytes(48));
  const state = b64url(crypto.randomBytes(24));
  pending.set(state, { verifier, createdAt: now, integrationId: opts.integrationId });
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: opts.scopes.join(" "),
    code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    state,
    access_type: "offline", // ask for a refresh token
    prompt: "select_account consent", // let the user pick which account; always return a refresh token
    include_granted_scopes: "true",
    ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
  }).toString();
  return { authUrl: url.toString(), state };
}

/** Validate the callback's state and return the PKCE verifier. One-time use. */
export function takePending(state: string | null, integrationId: string, now = Date.now()) {
  const p = state ? pending.get(state) : undefined;
  if (state) pending.delete(state);
  if (!p || p.integrationId !== integrationId || now - p.createdAt > PENDING_TTL)
    throw new OAuthError("This sign-in link expired or didn't start here. Click Connect again.", "bad_state");
  return p.verifier;
}

async function tokenRequest(fetchImpl: Fetch, body: Record<string, string>) {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new OAuthError(json.error_description ?? json.error ?? `Google token request failed (${res.status})`, json.error);
  return json;
}

export async function exchangeCode(
  fetchImpl: Fetch,
  o: { code: string; verifier: string; clientId: string; clientSecret: string; redirectUri: string; now?: number },
): Promise<GoogleTokens & { email: string | null }> {
  const j = await tokenRequest(fetchImpl, {
    code: o.code,
    code_verifier: o.verifier,
    client_id: o.clientId,
    client_secret: o.clientSecret,
    redirect_uri: o.redirectUri,
    grant_type: "authorization_code",
  });
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? null,
    expiresAt: (o.now ?? Date.now()) + Number(j.expires_in ?? 3600) * 1000,
    scope: j.scope ?? "",
    email: emailFromIdToken(j.id_token),
  };
}

export async function refreshTokens(
  fetchImpl: Fetch,
  o: { refreshToken: string; clientId: string; clientSecret: string; now?: number },
): Promise<GoogleTokens> {
  const j = await tokenRequest(fetchImpl, {
    refresh_token: o.refreshToken,
    client_id: o.clientId,
    client_secret: o.clientSecret,
    grant_type: "refresh_token",
  });
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? o.refreshToken, // Google usually omits it on refresh
    expiresAt: (o.now ?? Date.now()) + Number(j.expires_in ?? 3600) * 1000,
    scope: j.scope ?? "",
  };
}

export async function revoke(fetchImpl: Fetch, token: string) {
  // Best effort: a failed revoke must not block disconnecting locally.
  await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
}

/** The id_token came straight from Google's token endpoint over TLS, so we only decode it to show the account email. */
export function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

/**
 * Calendar and Gmail share one OAuth client, and Google ties all of an account's tokens for a client to one grant:
 * revoking any of them withdraws access for both. Only revoke when no other Google integration still uses the account.
 */
export function googleAccountUsedElsewhere(db: { prepare(sql: string): { all(...a: unknown[]): unknown[] } }, accountId: string, integrationId: string): boolean {
  const rows = db.prepare("SELECT id, config FROM integrations WHERE id IN ('google-calendar', 'gmail') AND id != ?").all(integrationId) as { id: string; config: string }[];
  return rows.some((r) => (JSON.parse(r.config).accounts ?? []).some((a: { id: string }) => a.id === accountId));
}
