import express from "express";
import type { DB } from "../db";
import { HttpError } from "../repo";
import { dayKey } from "../time";
import { getIntegration, makeContext, type RegistryOptions } from "../integrations/registry";
import { aiSettings } from "../integrations/claude";
import { buildContext } from "./context";
import { latest, makeBriefing, makeCheckIn } from "./assistant";

/** Express 4 doesn't catch rejected promises. */
const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => (req: express.Request, res: express.Response, next: express.NextFunction) =>
  fn(req, res).catch(next);

export function aiRouter(db: DB, opts: RegistryOptions = {}) {
  const r = express.Router();
  const now = () => (opts.now ?? Date.now)();
  const settings = () => aiSettings(makeContext(db, getIntegration("claude")!, opts));
  const deps = () => {
    const s = settings();
    if (!s.apiKey) throw new HttpError(400, "Connect the AI assistant first: add your Claude API key under Integrations.");
    return { apiKey: s.apiKey, fetch: opts.fetch, now };
  };
  const projectId = (req: express.Request) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Invalid project id");
    return n;
  };

  // Exactly what would be sent, so the user can check before anything leaves the computer.
  r.get("/preview", (req, res) => {
    const pid = req.query.projectId ? Number(req.query.projectId) : undefined;
    res.json(buildContext(db, settings().sources, { now: now(), projectId: pid }));
  });

  r.get("/briefing", (_req, res) => res.json(latest(db, "briefing", dayKey(now()))));
  r.post("/briefing", wrap(async (_req, res) => res.json(await makeBriefing(db, deps(), settings().sources))));

  r.get("/projects/:id", (req, res) => res.json(latest(db, "project", dayKey(now()), projectId(req))));
  r.post("/projects/:id", wrap(async (req, res) => res.json(await makeCheckIn(db, deps(), settings().sources, projectId(req)))));
  return r;
}
