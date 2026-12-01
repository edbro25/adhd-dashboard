// Gmail integration: read-only, any number of Google accounts.
// Stores thread metadata (subject, sender, date, labels) and Gmail's short snippet. Never message bodies.
// Never sends, archives, deletes or labels anything: it only holds the gmail.readonly scope.
//
// Uses the same Google OAuth client as Google Calendar (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET),
// but asks for its own consent so you can connect mail and calendar independently.
import { matchProject } from "../calendar";
import { listProjects } from "../repo";
import { exchangeCode, googleAccountUsedElsewhere, OAuthError, refreshTokens, revoke, startAuth, takePending, type GoogleTokens } from "./googleOAuth";
import type { Integration, IntegrationContext } from "./types";
import type { IntegrationAccount } from "../../shared/types";

const ID = "gmail";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"];
// Only requested when the user clicks "Allow drafts" (agent delegation). Lets the app create drafts; it still never sends.
const COMPOSE = "https://www.googleapis.com/auth/gmail.compose";
export const WINDOW_DAYS = 14;
// Skip noise Gmail already sorts away. Chats, spam and trash are excluded too.
const QUERY = `newer_than:${WINDOW_DAYS}d -in:chats -in:spam -in:trash -category:promotions -category:social -category:forums`;
const MAX_THREADS = 200;
const CONCURRENCY = 3;
// Gmail limits how many request "units" one user may spend per minute (a thread fetch costs 10).
// Fetch at most this many changed threads per sync; the rest follow on the next sync (newest first).
export const MAX_FETCHES_PER_SYNC = 60;

interface Account {
  id: string;
  email: string;
  tokens: GoogleTokens;
  error: string | null;
  needsReconnect?: boolean; // access expired/revoked (vs. a temporary problem like a rate limit)
}
interface Config {
  accounts?: Account[];
}

const accounts = (ctx: IntegrationContext) => ctx.getConfig<Config>().accounts ?? [];
function save(ctx: IntegrationContext, list: Account[]) {
  ctx.replaceConfig({ accounts: list });
  ctx.setStatus(list.length ? "connected" : "disconnected", list.find((a) => a.error)?.error ?? null);
}

function creds(ctx: IntegrationContext) {
  const clientId = ctx.env.GOOGLE_CLIENT_ID;
  const clientSecret = ctx.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new OAuthError("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first (the same ones Google Calendar uses).", "missing_env");
  return { clientId, clientSecret };
}

async function accessToken(ctx: IntegrationContext, acct: Account): Promise<string> {
  if (acct.tokens.expiresAt - 60_000 > ctx.now()) return acct.tokens.accessToken;
  if (!acct.tokens.refreshToken) throw new OAuthError(`Gmail access for ${acct.email} expired. Reconnect it.`, "invalid_grant");
  try {
    acct.tokens = await refreshTokens(ctx.fetch, { refreshToken: acct.tokens.refreshToken, ...creds(ctx), now: ctx.now() });
    return acct.tokens.accessToken;
  } catch (e) {
    if (e instanceof OAuthError && e.code === "invalid_grant")
      throw new OAuthError(`Gmail access for ${acct.email} expired or was revoked. Reconnect it. (Apps in Google's “Testing” mode must reconnect every 7 days.)`, "invalid_grant");
    throw e;
  }
}

async function get<T>(ctx: IntegrationContext, acct: Account, path: string, params: [string, string][] = [], retried = false): Promise<T> {
  const token = await accessToken(ctx, acct);
  const res = await ctx.fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}` } });
  const json = (await res.json().catch(() => ({}))) as any;
  if (res.status === 401) {
    // The access token was rejected early (e.g. revoked). Get a fresh one once; if Google refuses, the user must reconnect.
    if (retried) throw new OAuthError(`Google no longer accepts Gmail access for ${acct.email}. Reconnect it.`, "invalid_grant");
    acct.tokens = { ...acct.tokens, expiresAt: 0 };
    return get<T>(ctx, acct, path, params, true);
  }
  if (res.status === 403 && /has not been used|is disabled/i.test(json?.error?.message ?? ""))
    throw new OAuthError("The Gmail API isn't enabled in your Google Cloud project. Enable it (see docs/GMAIL.md), then Sync now.", "api_disabled");
  const reason = json?.error?.errors?.[0]?.reason ?? json?.error?.status ?? "";
  if (res.status === 429 || (res.status === 403 && /rate|quota/i.test(`${reason} ${json?.error?.message ?? ""}`)))
    throw new OAuthError("Gmail asked to slow down (per-minute limit). Progress is saved; it continues on the next sync.", "rate_limited");
  if (!res.ok) throw new Error(json?.error?.message ?? `Gmail API error (${res.status})`);
  return json as T;
}

// ---------- header parsing ----------
const header = (m: any, name: string): string => m.payload?.headers?.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
/** All addresses in a From/To/Cc header. */
const addresses = (v: string) => (v.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).map((a) => a.toLowerCase());
/** "Jane Doe <jane@x.com>" → "Jane Doe"; bare address → address. */
const displayName = (v: string) => (v.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? addresses(v)[0] ?? v).trim();
const AUTOMATED = /(^|[^a-z])(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce|alerts?)([^a-z]|@)/i;

interface Summary {
  subject: string; snippet: string | null; lastAt: number; lastFrom: string | null; lastIsMine: boolean; messageCount: number;
  unread: boolean; important: boolean; starred: boolean; inInbox: boolean; automated: boolean; hasOthers: boolean;
}

export function summarizeThread(thread: any, myEmail: string): Summary | null {
  const msgs = [...(thread.messages ?? [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  if (!msgs.length) return null;
  const me = myEmail.toLowerCase();
  const last = msgs[msgs.length - 1];
  const labels = new Set(msgs.flatMap((m) => m.labelIds ?? []));
  const lastFromHeader = header(last, "From");
  const lastIsMine = (last.labelIds ?? []).includes("SENT") || addresses(lastFromHeader).includes(me);
  const everyone = new Set(msgs.flatMap((m) => [...addresses(header(m, "From")), ...addresses(header(m, "To")), ...addresses(header(m, "Cc"))]));
  everyone.delete(me);
  const lastOther = [...msgs].reverse().find((m) => !(m.labelIds ?? []).includes("SENT") && !addresses(header(m, "From")).includes(me));
  const automated = !!lastOther && (AUTOMATED.test(header(lastOther, "From")) || !!header(lastOther, "List-Unsubscribe") || /bulk|list/i.test(header(lastOther, "Precedence")));
  return {
    subject: (header(msgs[0], "Subject") || "(no subject)").replace(/^\s*((re|fwd?|aw|sv):\s*)+/i, "").trim() || "(no subject)",
    snippet: last.snippet ? decodeEntities(last.snippet).slice(0, 300) : null,
    lastAt: Number(last.internalDate),
    lastFrom: lastIsMine ? "You" : displayName(lastFromHeader) || null,
    lastIsMine,
    messageCount: msgs.length,
    unread: labels.has("UNREAD"),
    important: labels.has("IMPORTANT"),
    starred: labels.has("STARRED"),
    inInbox: labels.has("INBOX"),
    automated,
    hasOthers: everyone.size > 0,
  };
}
const decodeEntities = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** Run `fn` over items with limited concurrency; stop starting new work after the first failure, then rethrow it. */
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: unknown = null;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (!failure && next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (e) {
        failure ??= e;
      }
    }
  }));
  if (failure) throw failure;
}

async function syncAccount(ctx: IntegrationContext, acct: Account): Promise<number> {
  const listed: { id: string; historyId: string }[] = [];
  let pageToken: string | undefined;
  do {
    const page = await get<{ threads?: { id: string; historyId: string }[]; nextPageToken?: string }>(ctx, acct, "/threads", [
      ["q", QUERY], ["maxResults", "100"], ...(pageToken ? [["pageToken", pageToken] as [string, string]] : []),
    ]);
    listed.push(...(page.threads ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && listed.length < MAX_THREADS);

  const known = new Map(
    (ctx.db.prepare("SELECT thread_id, history_id FROM email_threads WHERE account_id = ?").all(acct.id) as { thread_id: string; history_id: string }[]).map((r) => [r.thread_id, r.history_id]),
  );
  // Threads that left the 14-day window (or were deleted) disappear. The listing is complete, so this is safe
  // even if fetching details stops early below.
  const seen = new Set(listed.map((t) => t.id));
  for (const r of ctx.db.prepare("SELECT id, thread_id FROM email_threads WHERE account_id = ?").all(acct.id) as { id: string; thread_id: string }[])
    if (!seen.has(r.thread_id)) ctx.db.prepare("DELETE FROM email_threads WHERE id = ?").run(r.id);

  // Only fetch threads that changed since the last sync (Gmail bumps historyId on any change), newest first, within budget.
  const changed = listed.filter((t) => known.get(t.id) !== t.historyId).slice(0, MAX_FETCHES_PER_SYNC);
  const projects = listProjects(ctx.db);
  const now = ctx.now();
  const upsert = ctx.db.prepare(`
    INSERT INTO email_threads (id, account_id, thread_id, subject, snippet, last_at, last_from, last_is_mine, message_count, unread, important, starred,
      in_inbox, automated, has_others, history_id, project_id, project_source, synced_at)
    VALUES (@id, @account, @threadId, @subject, @snippet, @lastAt, @lastFrom, @lastIsMine, @messageCount, @unread, @important, @starred,
      @inInbox, @automated, @hasOthers, @historyId, @projectId, @source, @now)
    ON CONFLICT(id) DO UPDATE SET subject = excluded.subject, snippet = excluded.snippet, last_at = excluded.last_at, last_from = excluded.last_from,
      last_is_mine = excluded.last_is_mine, message_count = excluded.message_count, unread = excluded.unread, important = excluded.important,
      starred = excluded.starred, in_inbox = excluded.in_inbox, automated = excluded.automated, has_others = excluded.has_others,
      history_id = excluded.history_id, synced_at = excluded.synced_at,
      project_id = CASE WHEN email_threads.project_source = 'manual' THEN email_threads.project_id ELSE excluded.project_id END,
      project_source = CASE WHEN email_threads.project_source = 'manual' THEN 'manual' ELSE excluded.project_source END
  `);
  let saved = 0;
  // Each thread is saved as soon as it arrives, so a rate limit mid-way keeps everything fetched so far.
  await pool(changed, CONCURRENCY, async (t) => {
    const thread = await get<any>(ctx, acct, `/threads/${t.id}`, [
      ["format", "metadata"],
      ...["From", "To", "Cc", "Subject", "List-Unsubscribe", "Precedence"].map((h) => ["metadataHeaders", h] as [string, string]),
    ]);
    const s = summarizeThread(thread, acct.email);
    if (!s) return;
    const pid = matchProject(`${s.subject} ${s.lastIsMine ? "" : s.lastFrom ?? ""}`, projects);
    upsert.run({
      id: `${acct.id}|${t.id}`, account: acct.id, threadId: t.id, historyId: t.historyId, now,
      ...s, lastIsMine: +s.lastIsMine, unread: +s.unread, important: +s.important, starred: +s.starred, inInbox: +s.inInbox,
      automated: +s.automated, hasOthers: +s.hasOthers, projectId: pid, source: pid ? "auto" : null,
    });
    saved++;
  });
  return saved;
}

export const gmail: Integration = {
  id: ID,
  name: "Gmail",
  category: "email",
  phase: 3,
  available: true,
  description: "See which emails are waiting on you and which need a follow-up, linked to your projects. Read-only: never sends, archives or deletes.",
  scopes: [
    { id: "gmail.readonly", description: "Read email metadata and short previews (bodies are never stored)" },
    { id: "email", description: "See each account's address, to tell accounts apart" },
  ],
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],

  async connect(ctx, opts) {
    const { clientId } = creds(ctx);
    if (!accounts(ctx).length) ctx.setStatus("connecting");
    const scopes = opts?.upgrade === "drafts" ? [...SCOPES, COMPOSE] : SCOPES;
    return { authUrl: startAuth({ integrationId: ID, clientId, redirectUri: ctx.redirectUri, scopes, now: ctx.now(), loginHint: opts?.account }).authUrl };
  },

  async handleCallback(ctx, params) {
    const list = accounts(ctx);
    if (params.get("error")) {
      if (!list.length) ctx.setStatus("disconnected");
      throw new OAuthError(params.get("error") === "access_denied" ? "You cancelled the Google sign-in." : `Google returned an error: ${params.get("error")}`, "denied");
    }
    const verifier = takePending(params.get("state"), ID, ctx.now());
    const code = params.get("code");
    if (!code) throw new OAuthError("Google didn't return an authorization code.", "no_code");
    const t = await exchangeCode(ctx.fetch, { code, verifier, ...creds(ctx), redirectUri: ctx.redirectUri, now: ctx.now() });
    if (!t.scope.includes("gmail.readonly")) throw new OAuthError("Gmail access wasn't granted. Connect again and tick the Gmail permission.", "scope");
    const { email, ...tokens } = t;
    const address = email ?? `gmail-account-${list.length + 1}`;
    const id = address.toLowerCase();
    const existing = list.find((a) => a.id === id);
    if (existing) {
      existing.tokens = { ...tokens, refreshToken: tokens.refreshToken ?? existing.tokens.refreshToken };
      existing.error = null;
      existing.needsReconnect = false;
    } else list.push({ id, email: address, tokens, error: null });
    save(ctx, list);
  },

  async disconnect(ctx, opts) {
    const list = accounts(ctx);
    const gone = opts?.account ? list.filter((a) => a.id === opts.account) : list;
    if (opts?.account && !gone.length) throw new OAuthError("That account isn't connected.", "bad_request");
    for (const a of gone) {
      const token = a.tokens.refreshToken ?? a.tokens.accessToken;
      if (token && !googleAccountUsedElsewhere(ctx.db, a.id, ID)) await revoke(ctx.fetch, token);
      ctx.db.prepare("DELETE FROM email_threads WHERE account_id = ?").run(a.id);
    }
    save(ctx, list.filter((a) => !gone.includes(a)));
  },

  async sync(ctx) {
    const list = accounts(ctx);
    if (!list.length) throw new OAuthError("Gmail isn't connected.", "not_connected");
    let items = 0;
    const expired = new Set<string>();
    for (const acct of list) {
      try {
        items += await syncAccount(ctx, acct);
        acct.error = null;
        acct.needsReconnect = false;
      } catch (e) {
        acct.error = (e as Error).message; // others keep syncing; this account's threads are kept
        acct.needsReconnect = (e as { code?: string }).code === "invalid_grant";
        if (acct.needsReconnect) expired.add(acct.id);
      }
    }
    save(ctx, list);
    if (list.every((a) => a.error))
      throw new OAuthError(list.length === 1 ? list[0].error! : `None of your Gmail accounts could sync. ${list[0].error}`, list.every((a) => expired.has(a.id)) ? "invalid_grant" : "sync_failed");
    return { items };
  },

  describe(ctx) {
    const list = accounts(ctx);
    const counts = new Map(
      (ctx.db.prepare("SELECT account_id, COUNT(*) n FROM email_threads GROUP BY account_id").all() as { account_id: string; n: number }[]).map((r) => [r.account_id, r.n]),
    );
    const out: IntegrationAccount[] = list.map((a) => ({
      id: a.id, email: a.email, error: a.error, needsReconnect: !!a.needsReconnect, threads: counts.get(a.id) ?? 0,
      canWrite: !!a.tokens?.scope?.includes("gmail.compose"),
    }));
    return { account: list[0]?.email ?? null, accounts: out };
  },
};

// ---------- used by agent delegation (only after the user approves, or to read a thread they delegated) ----------

/** Run one authenticated Gmail request for an account, saving refreshed tokens. */
async function withAccount<T>(ctx: IntegrationContext, accountId: string, fn: (acct: Account) => Promise<T>): Promise<T> {
  const list = accounts(ctx);
  const acct = list.find((a) => a.id === accountId);
  if (!acct) throw new OAuthError(`Gmail account ${accountId} isn't connected.`, "bad_request");
  try {
    return await fn(acct);
  } finally {
    ctx.replaceConfig({ accounts: list }); // keep any refreshed token
  }
}

const b64urlDecode = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const stripHtml = (h: string) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
function bodyText(part: any): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return b64urlDecode(part.body.data);
  for (const p of part.parts ?? []) {
    const t = bodyText(p);
    if (t) return t;
  }
  if (part.mimeType === "text/html" && part.body?.data) return decodeEntities(stripHtml(b64urlDecode(part.body.data)));
  return "";
}
/** Drop quoted history ("On … wrote:" and "> " lines) so each message shows only what's new. */
const unquote = (t: string) => t.split(/\n(?:On .{0,200} wrote:|-{2,} ?Original Message ?-{2,})/)[0].split("\n").filter((l) => !l.startsWith(">")).join("\n").trim();

/** The last few messages of a synced thread, as plain text, for drafting a reply. */
export async function readThread(ctx: IntegrationContext, threadRowId: string) {
  const row = ctx.db.prepare("SELECT account_id, thread_id, subject FROM email_threads WHERE id = ?").get(threadRowId) as { account_id: string; thread_id: string; subject: string } | undefined;
  if (!row) throw new OAuthError("That email thread isn't in the dashboard (only the last 14 days are synced).", "bad_request");
  return withAccount(ctx, row.account_id, async (acct) => {
    const t = await get<any>(ctx, acct, `/threads/${row.thread_id}`, [["format", "full"]]);
    const msgs = [...(t.messages ?? [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate)).slice(-5);
    return {
      account: acct.email,
      subject: row.subject,
      messages: msgs.map((m) => ({
        from: header(m, "From"),
        to: header(m, "To"),
        date: new Date(Number(m.internalDate)).toISOString(),
        isMine: (m.labelIds ?? []).includes("SENT"),
        text: unquote(bodyText(m.payload)).slice(0, 3000),
      })),
      _replyTo: { threadId: row.thread_id, messageId: header(msgs[msgs.length - 1] ?? {}, "Message-ID"), lastFrom: header(msgs[msgs.length - 1] ?? {}, "From") },
    };
  });
}

const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`);

/** Create a Gmail draft (never sends). Replies stay in their thread. Returns a link to the draft. */
export async function createDraft(
  ctx: IntegrationContext,
  p: { account: string; to: string; subject: string; body: string; threadRowId?: string | null },
): Promise<{ url: string }> {
  return withAccount(ctx, p.account.toLowerCase(), async (acct) => {
    if (!acct.tokens.scope.includes("gmail.compose"))
      throw new OAuthError(`Drafts aren't allowed for ${acct.email} yet. Click "Allow drafts" on its Gmail row under Integrations, then approve again.`, "needs_permission");
    let threadId: string | undefined;
    let inReplyTo = "";
    if (p.threadRowId) {
      const row = ctx.db.prepare("SELECT thread_id FROM email_threads WHERE id = ?").get(p.threadRowId) as { thread_id: string } | undefined;
      if (row) {
        threadId = row.thread_id;
        const t = await get<any>(ctx, acct, `/threads/${row.thread_id}`, [["format", "metadata"], ["metadataHeaders", "Message-ID"]]);
        const last = [...(t.messages ?? [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate)).pop();
        inReplyTo = last ? header(last, "Message-ID") : "";
      }
    }
    const raw = [
      `To: ${p.to}`,
      `Subject: ${encodeHeader(p.subject)}`,
      ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      p.body,
    ].join("\r\n");
    const token = await accessToken(ctx, acct);
    const res = await ctx.fetch(`${API}/drafts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { raw: Buffer.from(raw, "utf8").toString("base64url"), ...(threadId ? { threadId } : {}) } }),
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(json?.error?.message ?? `Gmail couldn't create the draft (${res.status})`);
    return { url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(acct.email)}#drafts?compose=${json.message?.id ?? ""}` };
  });
}
