// GitHub integration: read-only, any number of accounts, authenticated with fine-grained personal access tokens.
//
// Why tokens instead of OAuth: GitHub OAuth apps can't request read-only access to private repositories
// (the only scope that covers them is `repo`, which also grants write). A fine-grained token can be limited
// to read-only and to the repositories the user picks, and needs no app registration.
//
// Stored config (integrations.config, never sent to the browser): { accounts: [{ id, login, token, error }] }
// Repos and activity live in github_repos / github_activity.
import { matchProject } from "../calendar";
import { listProjects } from "../repo";
import { reposFor } from "../github";
import { addDays, startOfDay } from "../time";
import { OAuthError } from "./googleOAuth";
import type { Integration, IntegrationContext } from "./types";
import type { IntegrationAccount } from "../../shared/types";

const ID = "github";
const API = "https://api.github.com";
const DAYS = 30;
const MAX_REPO_PAGES = 10; // 1,000 repositories per account
const MAX_COMMIT_PAGES = 3; // 300 commits per repo per 30 days

interface Account {
  id: string; // lower-cased login
  login: string;
  token: string;
  error: string | null;
  needsReconnect?: boolean;
}
interface Config {
  accounts?: Account[];
}

class GitHubError extends OAuthError {}

const accounts = (ctx: IntegrationContext) => ctx.getConfig<Config>().accounts ?? [];
function save(ctx: IntegrationContext, list: Account[]) {
  ctx.replaceConfig({ accounts: list });
  ctx.setStatus(list.length ? "connected" : "disconnected", list.find((a) => a.error)?.error ?? null);
}

async function gh<T>(ctx: IntegrationContext, token: string, path: string, params: Record<string, string> = {}): Promise<{ data: T; next: boolean; status: number }> {
  const qs = new URLSearchParams(params).toString();
  const res = await ctx.fetch(`${API}${path}${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "adhd-dashboard" },
  });
  if (res.status === 401) throw new GitHubError("GitHub rejected the token: it expired or was revoked. Create a new one and reconnect.", "invalid_grant");
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") throw new GitHubError("GitHub rate limit reached; will retry on the next sync.", "rate_limited");
  const data = (await res.json().catch(() => null)) as T;
  if (!res.ok && res.status !== 404 && res.status !== 409) throw new GitHubError((data as any)?.message ?? `GitHub API error (${res.status})`, "api");
  return { data, next: /rel="next"/.test(res.headers.get("link") ?? ""), status: res.status };
}

async function paged<T>(ctx: IntegrationContext, token: string, path: string, params: Record<string, string>, maxPages: number): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await gh<T[]>(ctx, token, path, { ...params, per_page: "100", page: String(page) });
    if (r.status === 404 || r.status === 409 || !Array.isArray(r.data)) break; // gone / empty repository
    out.push(...r.data);
    if (!r.next) break;
  }
  return out;
}

const repoKey = (accountId: string, fullName: string) => `${accountId}|${fullName}`;
const ts = (s: string | null | undefined) => (s ? Date.parse(s) : null);
/** "walmart-agent" → "walmart agent" so project names match repo names. */
const repoWords = (fullName: string) => fullName.split("/")[1].replace(/[-_.]+/g, " ");

async function syncRepos(ctx: IntegrationContext, acct: Account) {
  const repos = await paged<any>(ctx, acct.token, "/user/repos", { sort: "pushed", affiliation: "owner,collaborator,organization_member" }, MAX_REPO_PAGES);
  const projects = listProjects(ctx.db);
  const upsert = ctx.db.prepare(`
    INSERT INTO github_repos (id, account_id, full_name, private, default_branch, pushed_at, html_url, project_id, project_source)
    VALUES (@id, @account, @fullName, @private, @branch, @pushedAt, @url, @projectId, @source)
    ON CONFLICT(id) DO UPDATE SET private = excluded.private, default_branch = excluded.default_branch,
      pushed_at = excluded.pushed_at, html_url = excluded.html_url,
      project_id = CASE WHEN github_repos.project_source = 'manual' THEN github_repos.project_id ELSE excluded.project_id END,
      project_source = CASE WHEN github_repos.project_source = 'manual' THEN 'manual' ELSE excluded.project_source END
  `);
  const seen = new Set<string>();
  ctx.db.transaction(() => {
    for (const r of repos) {
      const id = repoKey(acct.id, r.full_name);
      seen.add(id);
      const pid = matchProject(repoWords(r.full_name), projects);
      upsert.run({
        id, account: acct.id, fullName: r.full_name, private: r.private ? 1 : 0, branch: r.default_branch ?? null,
        pushedAt: ts(r.pushed_at), url: r.html_url ?? null, projectId: pid, source: pid ? "auto" : null,
      });
    }
    // Repos this token can no longer see (deleted, access removed): drop them and their activity.
    for (const r of ctx.db.prepare("SELECT id FROM github_repos WHERE account_id = ?").all(acct.id) as { id: string }[])
      if (!seen.has(r.id)) ctx.db.prepare("DELETE FROM github_repos WHERE id = ?").run(r.id);
  })();
}

interface ActivityRow { id: string; kind: string; number: number | null; title: string; url: string | null; author: string | null; isMine: number; state: string | null; at: number; createdAt: number | null }

async function repoActivity(ctx: IntegrationContext, acct: Account, repoId: string, fullName: string, since: number): Promise<ActivityRow[]> {
  const sinceIso = new Date(since).toISOString();
  const me = acct.login.toLowerCase();
  const mine = (login: string | null | undefined) => (login?.toLowerCase() === me ? 1 : 0);
  const out: ActivityRow[] = [];

  for (const c of await paged<any>(ctx, acct.token, `/repos/${fullName}/commits`, { since: sinceIso }, MAX_COMMIT_PAGES)) {
    const at = ts(c.commit?.author?.date ?? c.commit?.committer?.date);
    if (!at) continue;
    out.push({
      id: `${repoId}:commit:${c.sha}`, kind: "commit", number: null, title: String(c.commit?.message ?? "").split("\n")[0].slice(0, 200) || "(no message)",
      url: c.html_url ?? null, author: c.author?.login ?? c.commit?.author?.name ?? null, isMine: mine(c.author?.login), state: null, at, createdAt: at,
    });
  }
  // PRs: newest-updated first; stop at the window edge.
  for (const p of await paged<any>(ctx, acct.token, `/repos/${fullName}/pulls`, { state: "all", sort: "updated", direction: "desc" }, 1)) {
    const at = ts(p.updated_at)!;
    if (at < since) break;
    out.push({
      id: `${repoId}:pr:${p.number}`, kind: "pr", number: p.number, title: p.title, url: p.html_url, author: p.user?.login ?? null, isMine: mine(p.user?.login),
      state: p.merged_at ? "merged" : p.state, at, createdAt: ts(p.created_at),
    });
  }
  // Issues endpoint also returns PRs; skip those.
  for (const i of await paged<any>(ctx, acct.token, `/repos/${fullName}/issues`, { state: "all", since: sinceIso }, 2)) {
    if (i.pull_request) continue;
    out.push({
      id: `${repoId}:issue:${i.number}`, kind: "issue", number: i.number, title: i.title, url: i.html_url, author: i.user?.login ?? null, isMine: mine(i.user?.login),
      state: i.state, at: ts(i.updated_at)!, createdAt: ts(i.created_at),
    });
  }
  return out;
}

function replaceActivity(ctx: IntegrationContext, repoId: string, rows: ActivityRow[]) {
  const ins = ctx.db.prepare(
    "INSERT OR REPLACE INTO github_activity (id, repo_id, kind, number, title, url, author, is_mine, state, at, created_at) VALUES (@id, @repoId, @kind, @number, @title, @url, @author, @isMine, @state, @at, @createdAt)",
  );
  ctx.db.transaction(() => {
    ctx.db.prepare("DELETE FROM github_activity WHERE repo_id = ?").run(repoId);
    for (const r of rows) ins.run({ ...r, repoId });
  })();
}

export const github: Integration = {
  id: ID,
  name: "GitHub",
  category: "dev",
  phase: 3,
  available: true,
  description: "Link repositories to projects and see commits, pull requests and issues on your project cards.",
  scopes: [
    { id: "metadata", description: "See which repositories you've given the token access to" },
    { id: "contents", description: "Read commit history (Contents: read-only)" },
    { id: "pull_requests", description: "Read pull requests (read-only)" },
    { id: "issues", description: "Read issues (read-only)" },
  ],
  requiredEnv: [],

  async connect(ctx, opts) {
    const token = opts?.token;
    if (!token) throw new GitHubError("Paste a GitHub token to connect (see the steps on the GitHub card).", "bad_request");
    if (!/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]{20,}$/.test(token)) throw new GitHubError("That doesn't look like a GitHub token. It should start with github_pat_.", "bad_request");
    const me = await gh<any>(ctx, token, "/user");
    if (me.status !== 200 || !me.data?.login) throw new GitHubError("GitHub didn't accept that token.", "bad_request");
    const list = accounts(ctx);
    const id = String(me.data.login).toLowerCase();
    const existing = list.find((a) => a.id === id);
    if (existing) Object.assign(existing, { token, error: null, needsReconnect: false, login: me.data.login });
    else list.push({ id, login: me.data.login, token, error: null });
    save(ctx, list);
    return { authUrl: null };
  },

  async disconnect(ctx, opts) {
    const list = accounts(ctx);
    const gone = opts?.account ? list.filter((a) => a.id === opts.account) : list;
    if (opts?.account && !gone.length) throw new GitHubError("That account isn't connected.", "bad_request");
    for (const a of gone) ctx.db.prepare("DELETE FROM github_repos WHERE account_id = ?").run(a.id); // activity cascades
    save(ctx, list.filter((a) => !gone.includes(a)));
    // Tokens can't be revoked from here; the UI reminds the user to delete it on GitHub.
  },

  async sync(ctx) {
    const list = accounts(ctx);
    if (!list.length) throw new GitHubError("GitHub isn't connected.", "not_connected");
    const since = addDays(startOfDay(ctx.now()), -DAYS);
    const taken = new Set<string>(); // a repo visible to two accounts is synced once
    let items = 0;
    const expired = new Set<string>();
    for (const acct of list) {
      try {
        await syncRepos(ctx, acct);
        for (const r of ctx.db.prepare("SELECT id, full_name, project_id FROM github_repos WHERE account_id = ?").all(acct.id) as { id: string; full_name: string; project_id: number | null }[]) {
          if (!r.project_id || taken.has(r.full_name.toLowerCase())) {
            ctx.db.prepare("DELETE FROM github_activity WHERE repo_id = ?").run(r.id); // unlinked or duplicate: no activity
            continue;
          }
          taken.add(r.full_name.toLowerCase());
          const rows = await repoActivity(ctx, acct, r.id, r.full_name, since);
          replaceActivity(ctx, r.id, rows);
          items += rows.length;
        }
        acct.error = null;
        acct.needsReconnect = false;
      } catch (e) {
        acct.error = (e as Error).message; // keep this account's last good data; others continue
        acct.needsReconnect = (e as { code?: string }).code === "invalid_grant";
        if (acct.needsReconnect) expired.add(acct.id);
      }
    }
    save(ctx, list);
    if (list.every((a) => a.error))
      throw new GitHubError(list.length === 1 ? list[0].error! : `None of your GitHub accounts could sync. ${list[0].error}`, list.every((a) => expired.has(a.id)) ? "invalid_grant" : "sync_failed");
    return { items };
  },

  describe(ctx) {
    const list = accounts(ctx);
    const out: IntegrationAccount[] = list.map((a) => ({ id: a.id, email: `@${a.login}`, error: a.error, needsReconnect: !!a.needsReconnect, repos: reposFor(ctx.db, a.id) }));
    return { account: list[0] ? `@${list[0].login}` : null, accounts: out };
  },

  /** Link a repository to a project (projectId null = deliberately unlinked). */
  async configure(ctx, body) {
    const { account, repo, projectId } = body as { account?: string; repo?: string; projectId?: number | null };
    if (typeof account !== "string" || typeof repo !== "string") throw new GitHubError("account and repo are required", "bad_request");
    if (projectId !== null && !(Number.isInteger(projectId) && ctx.db.prepare("SELECT 1 FROM projects WHERE id = ?").get(projectId)))
      throw new GitHubError("projectId must be a project id or null", "bad_request");
    const r = ctx.db.prepare("UPDATE github_repos SET project_id = ?, project_source = 'manual' WHERE id = ?").run(projectId, repoKey(account, repo));
    if (!r.changes) throw new GitHubError("Unknown repository for that account", "bad_request");
  },
};

// ---------- used by agent delegation, only after the user approves ----------

/** File an issue, or comment on an existing issue/PR, in a linked repository. Returns a link to it. */
export async function githubWrite(
  ctx: IntegrationContext,
  p: { repo: string; title?: string; body: string; number?: number | null },
): Promise<{ url: string }> {
  const repo = ctx.db.prepare("SELECT account_id FROM github_repos WHERE lower(full_name) = lower(?) LIMIT 1").get(p.repo) as { account_id: string } | undefined;
  if (!repo) throw new GitHubError(`${p.repo} isn't one of your connected repositories.`, "bad_request");
  const acct = accounts(ctx).find((a) => a.id === repo.account_id);
  if (!acct) throw new GitHubError("That repository's GitHub account isn't connected anymore.", "bad_request");
  const path = p.number ? `/repos/${p.repo}/issues/${p.number}/comments` : `/repos/${p.repo}/issues`;
  const res = await ctx.fetch(`${API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${acct.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "adhd-dashboard", "Content-Type": "application/json",
    },
    body: JSON.stringify(p.number ? { body: p.body } : { title: p.title, body: p.body }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (res.status === 403 || res.status === 404)
    throw new GitHubError(
      `GitHub didn't allow writing to ${p.repo}. Edit your token (Settings → Developer settings → Fine-grained tokens) and set Issues to "Read and write" for this repo, then approve again.`,
      "needs_permission",
    );
  if (res.status === 401) throw new GitHubError("GitHub rejected the token: it expired or was revoked.", "invalid_grant");
  if (!res.ok) throw new GitHubError(json?.message ?? `GitHub API error (${res.status})`, "api");
  return { url: json.html_url };
}
