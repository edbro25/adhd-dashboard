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
];
