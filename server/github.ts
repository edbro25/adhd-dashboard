// GitHub data the dashboard reads: repo ↔ project links and recent activity. Filled by integrations/github.ts.
import type { DB } from "./db";
import { DAY_MS } from "./time";
import type { DevActivity, DevSummary, GithubRepoLink } from "../shared/types";

type Row = Record<string, any>;

export const toRepo = (r: Row): GithubRepoLink => ({
  id: r.id,
  fullName: r.full_name,
  private: !!r.private,
  pushedAt: r.pushed_at,
  url: r.html_url,
  projectId: r.project_id,
  projectSource: r.project_source,
});

const toActivity = (r: Row): DevActivity => ({
  id: r.id,
  kind: r.kind,
  repo: r.full_name,
  number: r.number,
  title: r.title,
  url: r.url,
  author: r.author,
  isMine: !!r.is_mine,
  state: r.state,
  at: r.at,
  projectId: r.project_id,
});

export function reposFor(db: DB, accountId: string): GithubRepoLink[] {
  return (
    db.prepare("SELECT * FROM github_repos WHERE account_id = ? ORDER BY project_id IS NULL, COALESCE(pushed_at, 0) DESC, full_name").all(accountId) as Row[]
  ).map(toRepo);
}

/** Per-project summary for the project cards. Only projects with at least one linked repo appear. */
export function devSummaries(db: DB, now: number): Map<number, DevSummary> {
  const out = new Map<number, DevSummary>();
  const rows = db
    .prepare(
      `SELECT r.project_id pid, COUNT(DISTINCT r.full_name) repos,
         (SELECT COUNT(*) FROM github_activity a JOIN github_repos r2 ON r2.id = a.repo_id WHERE r2.project_id = r.project_id AND a.kind = 'commit' AND a.at >= ?) commits,
         (SELECT COUNT(*) FROM github_activity a JOIN github_repos r2 ON r2.id = a.repo_id WHERE r2.project_id = r.project_id AND a.kind = 'pr' AND a.state = 'open') prs,
         (SELECT COUNT(*) FROM github_activity a JOIN github_repos r2 ON r2.id = a.repo_id WHERE r2.project_id = r.project_id AND a.kind = 'issue' AND a.state = 'open') issues
       FROM github_repos r WHERE r.project_id IS NOT NULL GROUP BY r.project_id`,
    )
    .all(now - 7 * DAY_MS) as Row[];
  const latest = db.prepare(
    `SELECT a.*, r.full_name, r.project_id FROM github_activity a JOIN github_repos r ON r.id = a.repo_id
     WHERE r.project_id = ? ORDER BY a.at DESC LIMIT 1`,
  );
  for (const r of rows) {
    const l = latest.get(r.pid) as Row | undefined;
    out.set(r.pid, { repos: r.repos, commitsWeek: r.commits, openPrs: r.prs, openIssues: r.issues, latest: l ? toActivity(l) : null });
  }
  return out;
}

/** Most recent activity across linked repos (newest first). */
export function recentActivity(db: DB, limit = 8, projectId?: number): DevActivity[] {
  return (
    db
      .prepare(
        `SELECT a.*, r.full_name, r.project_id FROM github_activity a JOIN github_repos r ON r.id = a.repo_id
         WHERE r.project_id IS NOT NULL ${projectId ? "AND r.project_id = ?" : ""} ORDER BY a.at DESC LIMIT ?`,
      )
      .all(...(projectId ? [projectId, limit] : [limit])) as Row[]
  ).map(toActivity);
}
