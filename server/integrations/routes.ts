import express, { type NextFunction, type Request, type Response } from "express";
import type { DB } from "../db";
import { HttpError } from "../repo";
import { getIntegration, listIntegrations, makeContext, runSync, type RegistryOptions } from "./registry";

/** Express 4 doesn't catch rejected promises; forward them to the error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

function available(id: string) {
  const i = getIntegration(id);
  if (!i) throw new HttpError(404, "Unknown integration");
  if (!i.available) throw new HttpError(409, `${i.name} isn't available yet`);
  return i;
}

/** Errors from plugins carry user-facing messages; surface them as 400s rather than 500s. */
const userError = (e: unknown) => (e instanceof HttpError ? e : new HttpError(400, (e as Error).message));

export function integrationRouter(db: DB, opts: RegistryOptions = {}) {
  const r = express.Router();

  r.get("/", (_req, res) => res.json(listIntegrations(db, opts)));

  // Step 1: the UI asks for an auth URL and opens it.
  r.post("/:id/connect", wrap(async (req, res) => {
    const i = available(req.params.id);
    try {
      const account = typeof req.body?.account === "string" ? req.body.account : undefined;
      const token = typeof req.body?.token === "string" ? req.body.token.trim() : undefined;
      const upgrade = req.body?.upgrade === "drafts" || req.body?.upgrade === "events" ? req.body.upgrade : undefined;
      const result = await i.connect(makeContext(db, i, opts), { account, token, upgrade });
      // Token-based connections are complete right away: sync once so the UI has data.
      if (!result.authUrl) await runSync(db, i, opts);
      res.json(result);
    } catch (e) {
      throw userError(e);
    }
  }));

  // Step 2: the provider redirects the browser here. Finish auth, sync once, then go back to the Integrations page.
  r.get("/:id/callback", wrap(async (req, res) => {
    const i = available(req.params.id);
    const params = new URLSearchParams(req.query as Record<string, string>);
    try {
      await i.handleCallback?.(makeContext(db, i, opts), params);
      await runSync(db, i, opts);
      res.redirect(`/integrations?connected=${encodeURIComponent(i.id)}`);
    } catch (e) {
      res.redirect(`/integrations?error=${encodeURIComponent((e as Error).message)}`);
    }
  }));

  r.post("/:id/sync", wrap(async (req, res) => {
    const i = available(req.params.id);
    const result = await runSync(db, i, opts);
    res.status(result.ok ? 200 : 502).json(result.ok ? result : { error: result.error });
  }));

  r.patch("/:id", wrap(async (req, res) => {
    const i = available(req.params.id);
    if (!i.configure) throw new HttpError(400, "Nothing to configure");
    try {
      await i.configure(makeContext(db, i, opts), req.body ?? {});
    } catch (e) {
      throw userError(e);
    }
    // Re-sync with the new settings, but only if it's connected: syncing marks an integration connected.
    const enabled = (db.prepare("SELECT enabled FROM integrations WHERE id = ?").get(i.id) as { enabled: number } | undefined)?.enabled;
    if (enabled) await runSync(db, i, opts);
    res.json(listIntegrations(db, opts).find((x) => x.id === i.id));
  }));

  r.post("/:id/disconnect", wrap(async (req, res) => {
    const i = available(req.params.id);
    const account = typeof req.body?.account === "string" ? req.body.account : undefined;
    try {
      await i.disconnect(makeContext(db, i, opts), { account });
    } catch (e) {
      throw userError(e);
    }
    res.json(listIntegrations(db, opts).find((x) => x.id === i.id));
  }));

  return r;
}
