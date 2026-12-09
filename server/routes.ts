import express, { type NextFunction, type Request, type Response } from "express";
import type { DB } from "./db";
import * as repo from "./repo";
import { HttpError } from "./repo";
import { pauseTimer, resumeTimer, startTimer, stopTimer } from "./timer";
import { getDashboard } from "./dashboard";
import { getAnalytics } from "./analytics";
import { integrationRouter } from "./integrations/routes";
import { aiRouter } from "./ai/routes";
import { agentRouter } from "./agent/routes";
import type { RegistryOptions } from "./integrations/registry";
import type { RemoteAccess } from "./remote";
import { APP_ICON_MAX, isValidImageDataUrl } from "../shared/persona";
import { linkEvent, listEvents } from "./calendar";
import { updateThread } from "./email";
import { reportAway, resolveAway } from "./away";
import { clearSleepPause } from "./sleep";
import { claimWeeklySummary, weeklySummary } from "./summary";
import { startOfWeek, addDays } from "./time";
import { removeSampleData, resetAll, seedSampleData } from "./seed";
import { dayKey } from "./time";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Invalid id");
  return n;
};

export function apiRouter(db: DB, integrationOptions: RegistryOptions = {}, remote?: RemoteAccess) {
  const r = express.Router();

  // Home screen icon for "Add to Home Screen": your own picture (Settings → Home screen icon), or the default.
  // Declared before the shared 256 KB JSON parser because the picture is bigger than other requests.
  const iconRow = () => db.prepare("SELECT value FROM settings WHERE key = 'app_icon'").get() as { value: string } | undefined;
  r.get("/app-icon", (_req, res) => {
    const row = iconRow();
    if (!row) return res.redirect(302, "/apple-touch-icon.png");
    const m = (JSON.parse(row.value) as string).match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!m) return res.redirect(302, "/apple-touch-icon.png");
    res.set("Cache-Control", "no-cache").type(m[1]).send(Buffer.from(m[2], "base64"));
  });
  r.get("/app-icon/info", (_req, res) => res.json({ custom: !!iconRow() }));
  r.put("/app-icon", express.json({ limit: "1mb" }), (req, res) => {
    const image = req.body?.image;
    if (typeof image !== "string" || !isValidImageDataUrl(image, APP_ICON_MAX))
      throw new HttpError(400, "The icon must be a PNG, JPEG or WebP image under 500 KB.");
    db.prepare("INSERT INTO settings (key, value) VALUES ('app_icon', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(image));
    res.json({ custom: true });
  });
  r.delete("/app-icon", (_req, res) => {
    db.prepare("DELETE FROM settings WHERE key = 'app_icon'").run();
    res.json({ custom: false });
  });

  r.use(express.json({ limit: "256kb" }));

  // Every mutation responds with fresh dashboard data, so the UI updates in one round trip.
  const dash = () => getDashboard(db);

  r.get("/health", (_req, res) => res.json({ ok: true }));
  // Remote access (Cloudflare Tunnel) status for Settings, including whether this page is being viewed remotely.
  r.get("/remote-access", (_req, res, next) => {
    if (!remote) return res.json({ configured: false, protected: false, state: "off", hostname: null, error: null, viewer: { remote: false, email: null, via: null }, tailscale: { installed: false, cli: null, loggedIn: false, url: null, funnel: false } });
    remote.status(res).then((s) => res.json(s), next);
  });
  // Lets the menu bar panel report problems talking to the Mac app (otherwise invisible). Short, plain text only.
  r.post("/client-log", (req, res) => {
    const source = String(req.body?.source ?? "client").replace(/[^\w-]/g, "").slice(0, 20);
    const message = String(req.body?.message ?? "").replace(/[\r\n]+/g, " ").slice(0, 300);
    console.log(`[${source}] ${message}`);
    res.status(204).end();
  });
  r.get("/dashboard", (_req, res) => res.json(dash()));

  // timer
  // Any timer action answers the "paused while your Mac slept" nudge.
  r.post("/timer/start", (req, res) => {
    startTimer(db, Number(req.body.projectId), req.body.taskId ?? null);
    clearSleepPause(db);
    res.json(dash());
  });
  r.post("/timer/pause", (_req, res) => (pauseTimer(db), clearSleepPause(db), res.json(dash())));
  r.post("/timer/resume", (_req, res) => (resumeTimer(db), clearSleepPause(db), res.json(dash())));
  r.post("/timer/stop", (_req, res) => (stopTimer(db), clearSleepPause(db), res.json(dash())));
  r.post("/timer/sleep-pause/dismiss", (_req, res) => (clearSleepPause(db), res.json(dash())));

  // away periods (reported by the menu bar app's idle detection)
  r.post("/timer/away", (req, res) => {
    reportAway(db, Number(req.body?.from), Number(req.body?.to));
    res.json(dash());
  });
  r.post("/timer/away/resolve", (req, res) => {
    const action = req.body?.action;
    if (action !== "keep" && action !== "discard") throw new HttpError(400, "action must be keep or discard");
    resolveAway(db, action);
    res.json(dash());
  });

  // weekly summary: preview any time; "claim" returns it once per week when due (menu bar app)
  r.get("/summary/weekly", (_req, res) => {
    const s = repo.getSettings(db);
    res.json(weeklySummary(db, addDays(startOfWeek(Date.now(), s.weekStartsOn), -7)));
  });
  r.post("/summary/weekly/claim", (_req, res) => res.json(claimWeeklySummary(db)));

  // projects
  r.get("/projects", (req, res) => res.json(repo.listProjects(db, req.query.all === "1")));
  r.post("/projects", (req, res) => res.status(201).json(repo.createProject(db, req.body)));
  r.patch("/projects/:id", (req, res) => res.json(repo.updateProject(db, id(req), req.body)));
  r.post("/projects/reorder", (req, res) => (repo.reorderProjects(db, req.body.ids), res.json({ ok: true })));
  r.delete("/projects/:id", (req, res) => {
    const t = repo.getTimer(db);
    if (t.projectId === id(req)) stopTimer(db);
    repo.deleteProject(db, id(req));
    res.status(204).end();
  });

  // tasks
  r.get("/tasks", (req, res) =>
    res.json(repo.listTasks(db, { projectId: req.query.projectId ? Number(req.query.projectId) : undefined, status: req.query.status as any })),
  );
  r.post("/tasks", (req, res) => res.status(201).json(repo.createTask(db, req.body)));
  r.patch("/tasks/:id", (req, res) => res.json(repo.updateTask(db, id(req), req.body)));
  r.delete("/tasks/:id", (req, res) => (repo.deleteTask(db, id(req)), res.status(204).end()));

  // time entries
  r.post("/entries", (req, res) => res.status(201).json(repo.createManualEntry(db, req.body)));
  r.delete("/entries/:id", (req, res) => (repo.deleteEntry(db, id(req)), res.status(204).end()));

  // analytics: /analytics?from=YYYY-MM-DD&to=YYYY-MM-DD
  r.get("/analytics", (req, res) => {
    const to = String(req.query.to ?? dayKey(Date.now()));
    const from = String(req.query.from ?? to);
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) throw new HttpError(400, "from/to must be YYYY-MM-DD and from ≤ to");
    res.json(getAnalytics(db, from, to));
  });

  // settings
  r.get("/settings", (_req, res) => res.json(repo.getSettings(db)));
  r.patch("/settings", (req, res) => res.json(repo.updateSettings(db, req.body)));

  // data management
  r.get("/data/info", (_req, res) => res.json({ path: db.name }));
  r.post("/data/remove-sample", (_req, res) => (removeSampleData(db), res.json({ ok: true })));
  r.post("/data/load-sample", (_req, res) => (removeSampleData(db), seedSampleData(db), res.json({ ok: true })));
  r.post("/data/reset", (_req, res) => (resetAll(db), seedSampleData(db), res.json({ ok: true })));
  r.get("/data/export", (_req, res) => {
    res.setHeader("Content-Disposition", `attachment; filename="adhd-dashboard-${dayKey(Date.now())}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      projects: repo.listProjects(db, true),
      tasks: repo.listTasks(db),
      entries: repo.listEntries(db, 0, Date.now() + 1),
      settings: repo.getSettings(db),
    });
  });

  // integrations (Google Calendar live; others are descriptors)
  r.use("/integrations", integrationRouter(db, integrationOptions));
  r.use("/ai", aiRouter(db, integrationOptions));
  r.use("/agent", agentRouter(db, integrationOptions));

  // calendar events synced from integrations: /calendar/events?from=YYYY-MM-DD&to=YYYY-MM-DD
  r.get("/calendar/events", (req, res) => {
    const from = String(req.query.from ?? "");
    const to = String(req.query.to ?? from);
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) throw new HttpError(400, "from/to must be YYYY-MM-DD and from ≤ to");
    res.json(listEvents(db, from, to));
  });
  // email threads: link to a project and/or mark done (hidden until a newer message arrives)
  r.patch("/email/threads/:threadId", (req, res) => {
    const { projectId, done } = req.body ?? {};
    if (projectId !== undefined && projectId !== null && !(Number.isInteger(projectId) && projectId > 0)) throw new HttpError(400, "projectId must be a project id or null");
    if (done !== undefined && typeof done !== "boolean") throw new HttpError(400, "done must be true or false");
    updateThread(db, req.params.threadId, { projectId, done }, (integrationOptions.now ?? Date.now)());
    res.json(dash());
  });
  r.patch("/calendar/events/:eventId", (req, res) => {
    const pid = req.body?.projectId;
    if (pid !== null && !(Number.isInteger(pid) && pid > 0)) throw new HttpError(400, "projectId must be a project id or null");
    res.json(linkEvent(db, req.params.eventId, pid));
  });

  r.use((_req, _res, next) => next(new HttpError(404, "Not found")));
  r.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === "entity.too.large") return res.status(413).json({ error: "That's too large to upload." });
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "Internal error" : err.message });
  });
  return r;
}
