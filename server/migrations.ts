// Minimal database surface the migrations need, so they run on better-sqlite3 (Node) and sql.js (browser demo) alike.
interface Migratable {
  exec(sql: string): unknown;
  prepare(sql: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown };
  transaction(fn: (...a: any[]) => any): (...a: any[]) => any;
}

// Versioned schema migrations. Append new entries; never edit a released one.
export const migrations: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE projects (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#7c5cff',
        daily_goal_minutes INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
        is_current INTEGER NOT NULL DEFAULT 0,
        due_date TEXT,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        is_sample INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_tasks_project ON tasks(project_id);
      CREATE INDEX idx_tasks_completed ON tasks(completed_at);
      CREATE TABLE time_entries (
        id INTEGER PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        note TEXT,
        source TEXT NOT NULL DEFAULT 'timer'
      );
      CREATE INDEX idx_entries_started ON time_entries(started_at);
      CREATE INDEX idx_entries_project ON time_entries(project_id, started_at);
      CREATE TABLE timer_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        status TEXT NOT NULL DEFAULT 'idle',
        project_id INTEGER,
        task_id INTEGER,
        entry_id INTEGER,
        session_started_at INTEGER,
        session_accumulated_ms INTEGER NOT NULL DEFAULT 0,
        segment_started_at INTEGER
      );
      INSERT INTO timer_state (id) VALUES (1);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE integrations (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'disconnected',
        config TEXT NOT NULL DEFAULT '{}',
        last_sync_at INTEGER,
        last_error TEXT
      );
    `,
  },
  {
    version: 2,
    sql: `
      -- Events synced from calendar integrations (Google Calendar first). Read-only copies.
      CREATE TABLE calendar_events (
        id TEXT PRIMARY KEY,                 -- "<integration>:<calendarId>:<eventId>"
        integration_id TEXT NOT NULL,
        calendar_id TEXT NOT NULL,
        title TEXT NOT NULL,
        start_at INTEGER NOT NULL,
        end_at INTEGER NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        location TEXT,
        html_link TEXT,
        project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
        project_source TEXT,                 -- 'auto' (title match) | 'manual' (user picked; NULL project = unlinked on purpose)
        synced_at INTEGER NOT NULL
      );
      CREATE INDEX idx_cal_start ON calendar_events(start_at);
      CREATE INDEX idx_cal_project ON calendar_events(project_id, start_at);
    `,
  },
  {
    version: 3,
    sql: `
      -- A pending "you were away" period reported by the menu bar app, waiting for keep/discard.
      ALTER TABLE timer_state ADD COLUMN away_from INTEGER;
      ALTER TABLE timer_state ADD COLUMN away_to INTEGER;
    `,
  },
  {
    version: 4,
    sql: `
      -- Repositories visible to a connected GitHub account, and which project each one belongs to.
      CREATE TABLE github_repos (
        id TEXT PRIMARY KEY,                 -- "<accountId>|<owner/name>"
        account_id TEXT NOT NULL,
        full_name TEXT NOT NULL,
        private INTEGER NOT NULL DEFAULT 0,
        default_branch TEXT,
        pushed_at INTEGER,
        html_url TEXT,
        project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
        project_source TEXT                  -- 'auto' (name match) | 'manual'
      );
      CREATE INDEX idx_gh_repos_project ON github_repos(project_id);
      -- Recent activity in linked repositories (read-only copies).
      CREATE TABLE github_activity (
        id TEXT PRIMARY KEY,                 -- "<repoId>:commit:<sha>" | ":pr:<n>" | ":issue:<n>"
        repo_id TEXT NOT NULL REFERENCES github_repos(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,                  -- commit | pr | issue
        number INTEGER,
        title TEXT NOT NULL,
        url TEXT,
        author TEXT,
        is_mine INTEGER NOT NULL DEFAULT 0,
        state TEXT,                          -- open | closed | merged (commits: NULL)
        at INTEGER NOT NULL,                 -- commit date, or last update for PRs/issues
        created_at INTEGER
      );
      CREATE INDEX idx_gh_activity_repo ON github_activity(repo_id, at);
      CREATE INDEX idx_gh_activity_at ON github_activity(at);
    `,
  },
  {
    version: 5,
    sql: `
      -- Gmail threads from the last 14 days: metadata + Gmail's short snippet only, never message bodies.
      CREATE TABLE email_threads (
        id TEXT PRIMARY KEY,                 -- "<accountId>|<gmailThreadId>"
        account_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        snippet TEXT,
        last_at INTEGER NOT NULL,
        last_from TEXT,                      -- display name (or address) of the last sender
        last_is_mine INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 1,
        unread INTEGER NOT NULL DEFAULT 0,
        important INTEGER NOT NULL DEFAULT 0,
        starred INTEGER NOT NULL DEFAULT 0,
        in_inbox INTEGER NOT NULL DEFAULT 0,
        automated INTEGER NOT NULL DEFAULT 0, -- no-reply / notification senders
        has_others INTEGER NOT NULL DEFAULT 1,-- someone other than me is on the thread
        history_id TEXT,
        project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
        project_source TEXT,                 -- 'auto' | 'manual'
        dismissed_at INTEGER,                -- "Done": hidden until a newer message arrives
        synced_at INTEGER NOT NULL
      );
      CREATE INDEX idx_email_last ON email_threads(last_at);
      CREATE INDEX idx_email_project ON email_threads(project_id);
    `,
  },
  {
    version: 6,
    sql: `
      -- AI assistant results (morning briefings, project check-ins), with what they cost.
      CREATE TABLE ai_results (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,                  -- 'briefing' | 'project'
        day TEXT NOT NULL,                   -- local YYYY-MM-DD it was made for
        project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
        content TEXT NOT NULL,               -- JSON, already validated
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_ai_results ON ai_results(kind, day, project_id);
    `,
  },
  {
    version: 7,
    sql: `
      -- Delegated tasks. The agent reads through read-only tools and *proposes* actions; nothing happens until approved.
      CREATE TABLE agent_runs (
        id INTEGER PRIMARY KEY,
        prompt TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT '{}',   -- e.g. {"threadId": "..."} when delegated from an email
        status TEXT NOT NULL,                 -- running | done | failed
        summary TEXT,
        error TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        finished_at INTEGER
      );
      -- Audit trail: every tool the agent called and what it asked for.
      CREATE TABLE agent_steps (
        id INTEGER PRIMARY KEY,
        run_id INTEGER NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        tool TEXT NOT NULL,
        input TEXT NOT NULL,
        ok INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE agent_actions (
        id INTEGER PRIMARY KEY,
        run_id INTEGER NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,                   -- task_create | task_update | gmail_draft | github_issue | github_comment | calendar_block
        payload TEXT NOT NULL,                -- exactly what will be done (editable before approval)
        status TEXT NOT NULL DEFAULT 'pending', -- pending | done | rejected | failed
        result TEXT,                          -- e.g. {"url": "..."} after it ran
        error TEXT,
        created_at INTEGER NOT NULL,
        decided_at INTEGER
      );
      CREATE INDEX idx_agent_actions_status ON agent_actions(status);
    `,
  },
];

export function migrate(db: Migratable) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const current = (db.prepare("SELECT MAX(version) v FROM schema_version").get() as { v: number | null }).v ?? 0;
  for (const m of migrations) {
    if (m.version <= current) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_version VALUES (?, ?)").run(m.version, Date.now());
    })();
  }
}
