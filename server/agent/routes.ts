import express from "express";
import type { DB } from "../db";
import { HttpError } from "../repo";
import { getIntegration, makeContext, type RegistryOptions } from "../integrations/registry";
import { aiSettings } from "../integrations/claude";
import { approve, getRun, listRuns, reject, startRun } from "./agent";

const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => (req: express.Request, res: express.Response, next: express.NextFunction) =>
  fn(req, res).catch(next);
const idOf = (req: express.Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Invalid id");
  return n;
};

export function agentRouter(db: DB, opts: RegistryOptions = {}) {
  const r = express.Router();
  r.get("/runs", (_req, res) => res.json(listRuns(db)));
  r.get("/runs/:id", (req, res) => res.json(getRun(db, idOf(req))));
  r.post("/runs", (req, res) => {
    const s = aiSettings(makeContext(db, getIntegration("claude")!, opts));
    if (!s.apiKey) throw new HttpError(400, "Connect the AI assistant first: add your Claude API key under Integrations.");
    const threadId = typeof req.body?.threadId === "string" ? req.body.threadId : undefined;
    const id = startRun(db, { apiKey: s.apiKey, sources: s.sources, opts }, String(req.body?.prompt ?? ""), threadId ? { threadId } : {});
    res.status(202).json(getRun(db, id));
  });
  r.post("/actions/:id/approve", wrap(async (req, res) => res.json(await approve(db, opts, idOf(req), req.body?.edits ?? {}))));
  r.post("/actions/:id/reject", (req, res) => res.json(reject(db, idOf(req), (opts.now ?? Date.now)())));
  return r;
}
