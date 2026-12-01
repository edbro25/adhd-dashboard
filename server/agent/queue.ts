import type { DB } from "../db";

/** Delegated actions waiting for the user's approval. Kept dependency-free so the dashboard can import it. */
export function pendingCount(db: DB): number {
  return (db.prepare("SELECT COUNT(*) c FROM agent_actions WHERE status = 'pending'").get() as { c: number }).c;
}
