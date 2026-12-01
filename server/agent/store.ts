// Delegated tasks: reading runs and rejecting actions. Pure database code (no network), so the browser demo can use it.
import type { DB } from "../db";
import { HttpError } from "../repo";
import type { AgentAction, AgentRun } from "../../shared/types";

// ---------- row mapping ----------
type Row = Record<string, any>;
export const toAction = (r: Row): AgentAction => ({
  id: r.id, runId: r.run_id, kind: r.kind, payload: JSON.parse(r.payload), status: r.status,
  result: r.result ? JSON.parse(r.result) : null, error: r.error, createdAt: r.created_at, decidedAt: r.decided_at,
});

export function getRun(db: DB, id: number): AgentRun {
  const r = db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new HttpError(404, "Delegated task not found");
  return {
    id: r.id, prompt: r.prompt, status: r.status, summary: r.summary, error: r.error, costUsd: r.cost_usd, createdAt: r.created_at, finishedAt: r.finished_at,
    steps: (db.prepare("SELECT tool, input, ok FROM agent_steps WHERE run_id = ? ORDER BY id").all(id) as Row[]).map((s) => ({ tool: s.tool, input: JSON.parse(s.input), ok: !!s.ok })),
    actions: (db.prepare("SELECT * FROM agent_actions WHERE run_id = ? ORDER BY id").all(id) as Row[]).map(toAction),
  };
}

export function listRuns(db: DB, limit = 20): AgentRun[] {
  return (db.prepare("SELECT id FROM agent_runs ORDER BY created_at DESC LIMIT ?").all(limit) as { id: number }[]).map((r) => getRun(db, r.id));
}



export function reject(db: DB, actionId: number, now = Date.now()): AgentAction {
  const r = db.prepare("UPDATE agent_actions SET status = 'rejected', decided_at = ? WHERE id = ? AND status IN ('pending', 'failed')").run(now, actionId);
  if (!r.changes) throw new HttpError(409, "Only pending or failed actions can be rejected");
  return toAction(db.prepare("SELECT * FROM agent_actions WHERE id = ?").get(actionId) as Row);
}
