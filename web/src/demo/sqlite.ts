// A tiny better-sqlite3–compatible wrapper around sql.js (SQLite compiled to WebAssembly), so the server's own
// modules (repo, timer, dashboard, analytics, …) run unchanged in the browser for the live demo.
import initSqlJs, { type BindParams, type Database, type SqlValue } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import type { DB } from "../../../server/db";

const norm = (v: unknown): SqlValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number" || typeof v === "string" || v instanceof Uint8Array) return v;
  return String(v);
};

/** better-sqlite3 accepts positional args or one object of named params (@name / :name / $name). */
function bindParams(args: unknown[]): BindParams {
  if (args.length === 1 && args[0] && typeof args[0] === "object" && !Array.isArray(args[0]) && !(args[0] instanceof Uint8Array)) {
    const out: Record<string, SqlValue> = {};
    for (const [k, v] of Object.entries(args[0] as Record<string, unknown>)) {
      const val = norm(v);
      out[`@${k}`] = val;
      out[`:${k}`] = val;
      out[`$${k}`] = val;
    }
    return out;
  }
  return args.map(norm);
}

class Statement {
  constructor(private db: Database, private sql: string) {}
  run(...args: unknown[]) {
    const st = this.db.prepare(this.sql);
    try {
      st.run(bindParams(args));
    } finally {
      st.free();
    }
    const changes = this.db.getRowsModified();
    const id = this.db.exec("SELECT last_insert_rowid()")[0]?.values[0][0] ?? 0;
    return { changes, lastInsertRowid: Number(id) };
  }
  get(...args: unknown[]) {
    const st = this.db.prepare(this.sql);
    try {
      st.bind(bindParams(args));
      return st.step() ? st.getAsObject() : undefined;
    } finally {
      st.free();
    }
  }
  all(...args: unknown[]) {
    const st = this.db.prepare(this.sql);
    const rows: Record<string, SqlValue>[] = [];
    try {
      st.bind(bindParams(args));
      while (st.step()) rows.push(st.getAsObject());
    } finally {
      st.free();
    }
    return rows;
  }
}

class BrowserDb {
  name = ":memory:";
  private depth = 0;
  constructor(private db: Database) {}
  prepare(sql: string) {
    return new Statement(this.db, sql);
  }
  exec(sql: string) {
    this.db.exec(sql);
    return this;
  }
  pragma(p: string) {
    this.db.exec(`PRAGMA ${p}`);
  }
  /** Same semantics as better-sqlite3: returns a function that runs `fn` in a transaction (savepoints when nested). */
  transaction<F extends (...a: any[]) => any>(fn: F): F {
    return ((...args: unknown[]) => {
      const sp = `sp${this.depth}`;
      this.db.exec(this.depth === 0 ? "BEGIN" : `SAVEPOINT ${sp}`);
      this.depth++;
      try {
        const r = fn(...args);
        this.depth--;
        this.db.exec(this.depth === 0 ? "COMMIT" : `RELEASE ${sp}`);
        return r;
      } catch (e) {
        this.depth--;
        this.db.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      }
    }) as F;
  }
}

export async function openBrowserDb(): Promise<DB> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new BrowserDb(new SQL.Database());
  db.pragma("foreign_keys = ON");
  return db as unknown as DB;
}
