import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "./migrations";

export { migrate };

export type DB = Database.Database;

export const defaultDbPath = () => path.resolve(process.env.DATABASE_PATH ?? "data/adhd-dashboard.db");

export function openDb(file = defaultDbPath()): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
