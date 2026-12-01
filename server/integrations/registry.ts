import type { DB } from "../db";
import type { IntegrationInfo } from "../../shared/types";
import { googleCalendar } from "./googleCalendar";
import type { Fetch, Integration, IntegrationContext, IntegrationStatus } from "./types";

// Plugins that aren't built yet are descriptors with "coming soon" behaviour,
// so the UI and the permission model can be reviewed before the code exists.
const notYet = async (): Promise<never> => {
  throw new Error("This integration ships in a later phase.");
};
const stub = (i: Omit<Integration, "connect" | "disconnect" | "sync" | "available">): Integration => ({
  ...i, available: false, connect: notYet, disconnect: notYet, sync: notYet,
});

export const integrations: Integration[] = [
  googleCalendar,
  stub({
    id: "github", name: "GitHub", category: "dev", phase: 3,
    description: "Link repositories to projects and show commits, pull requests and issues on project cards.",
    scopes: [{ id: "read:user", description: "Read your profile" }, { id: "repo:status", description: "Read commit and PR activity" }],
    requiredEnv: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  }),
  stub({
    id: "gmail", name: "Gmail", category: "email", phase: 3,
    description: "Surface project-related emails and follow-ups. Read-only: never sends, archives or deletes mail.",
    scopes: [{ id: "gmail.readonly", description: "Read message metadata and snippets" }],
    requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  }),
  stub({
    id: "claude", name: "Claude (AI assistant)", category: "ai", phase: 4,
    description: "Morning briefings, project summaries and next-action suggestions. Actions always need your approval.",
    scopes: [{ id: "summaries", description: "Send project names, tasks and tracked totals to the AI provider" }],
    requiredEnv: ["ANTHROPIC_API_KEY"],
  }),
];

export function getIntegration(id: string): Integration | undefined {
  return integrations.find((i) => i.id === id);
}

export interface RegistryOptions {
  fetch?: Fetch;
  env?: NodeJS.ProcessEnv;
  baseUrl?: string; // where the browser reaches this app, e.g. http://127.0.0.1:3000
  now?: () => number;
}

export function makeContext(db: DB, integration: Integration, opts: RegistryOptions = {}): IntegrationContext {
  db.prepare("INSERT OR IGNORE INTO integrations (id) VALUES (?)").run(integration.id);
  const read = () => JSON.parse((db.prepare("SELECT config FROM integrations WHERE id = ?").get(integration.id) as { config: string }).config);
  const write = (cfg: unknown) => db.prepare("UPDATE integrations SET config = ? WHERE id = ?").run(JSON.stringify(cfg), integration.id);
  const base = opts.baseUrl ?? process.env.APP_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`;
  return {
    db,
    fetch: opts.fetch ?? fetch,
    env: opts.env ?? process.env,
    redirectUri: `${base.replace(/\/$/, "")}/api/integrations/${integration.id}/callback`,
    now: opts.now ?? Date.now,
    getConfig: () => read(),
    setConfig: (patch) => write({ ...read(), ...patch }),
    replaceConfig: (next) => write(next),
    setStatus: (status: IntegrationStatus, error: string | null = null) =>
      db.prepare("UPDATE integrations SET status = ?, enabled = ?, last_error = ? WHERE id = ?").run(status, status === "connected" ? 1 : 0, error, integration.id),
  };
}

/** Run a sync, recording success/failure on the integration row. Never throws. */
export async function runSync(db: DB, integration: Integration, opts: RegistryOptions = {}) {
  const ctx = makeContext(db, integration, opts);
  try {
    const r = await integration.sync(ctx);
    db.prepare("UPDATE integrations SET status = 'connected', enabled = 1, last_sync_at = ?, last_error = NULL WHERE id = ?").run(ctx.now(), integration.id);
    return { ok: true as const, ...r };
  } catch (e) {
    const message = (e as Error).message;
    const code = (e as { code?: string }).code;
    // Expired/revoked access needs the user; anything else (network blip) stays connected and retries next tick.
    const needsUser = code === "invalid_grant" || code === "not_connected";
    db.prepare("UPDATE integrations SET status = ?, last_error = ? WHERE id = ?").run(needsUser ? "error" : "connected", message, integration.id);
    return { ok: false as const, error: message };
  }
}

export function connectedIntegrations(db: DB): Integration[] {
  const ids = new Set((db.prepare("SELECT id FROM integrations WHERE enabled = 1").all() as { id: string }[]).map((r) => r.id));
  return integrations.filter((i) => i.available && ids.has(i.id));
}

/** Background sync for every connected integration. Returns a stop function. */
export function startSyncLoop(db: DB, everyMs = 10 * 60_000, opts: RegistryOptions = {}) {
  const tick = () => connectedIntegrations(db).forEach((i) => void runSync(db, i, opts));
  const first = setTimeout(tick, 2_000);
  const timer = setInterval(tick, everyMs);
  first.unref?.();
  timer.unref?.();
  return () => (clearTimeout(first), clearInterval(timer));
}

export function listIntegrations(db: DB, opts: RegistryOptions = {}): IntegrationInfo[] {
  const rows = new Map(
    (db.prepare("SELECT * FROM integrations").all() as { id: string; status: IntegrationStatus; last_sync_at: number | null; last_error: string | null }[]).map((r) => [r.id, r]),
  );
  const env = opts.env ?? process.env;
  return integrations.map((i) => {
    const details = i.available && i.describe && rows.has(i.id) ? i.describe(makeContext(db, i, opts)) : {};
    return {
      id: i.id,
      name: i.name,
      description: i.description,
      category: i.category,
      phase: i.phase,
      scopes: i.scopes,
      missingEnv: i.requiredEnv.filter((k) => !env[k]),
      available: i.available,
      status: rows.get(i.id)?.status ?? "disconnected",
      lastSyncAt: rows.get(i.id)?.last_sync_at ?? null,
      lastError: rows.get(i.id)?.last_error ?? null,
      account: (details.account as string | null) ?? null,
      calendars: details.calendars as IntegrationInfo["calendars"],
    };
  });
}
