import type { DB } from "../db";
import type { Integration, IntegrationStatus } from "./types";

// Phase 3 plugins register here. Until then each is a descriptor with "coming soon" behaviour,
// so the UI and the permission model can be built and reviewed first.
const notYet = async (): Promise<never> => {
  throw new Error("This integration ships in a later phase.");
};
const stub = (i: Omit<Integration, "connect" | "disconnect" | "sync">): Integration => ({ ...i, connect: notYet, disconnect: notYet, sync: notYet });

export const integrations: Integration[] = [
  stub({
    id: "google-calendar", name: "Google Calendar", category: "calendar", phase: 3,
    description: "See upcoming meetings, compare scheduled work blocks to tracked time, and link events to projects.",
    scopes: [{ id: "calendar.readonly", description: "Read your calendar events" }],
    requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  }),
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

export function listIntegrations(db: DB) {
  const rows = new Map(
    (db.prepare("SELECT * FROM integrations").all() as { id: string; status: IntegrationStatus; last_sync_at: number | null; last_error: string | null }[]).map((r) => [r.id, r]),
  );
  return integrations.map((i) => ({
    id: i.id,
    name: i.name,
    description: i.description,
    category: i.category,
    phase: i.phase,
    scopes: i.scopes,
    missingEnv: i.requiredEnv.filter((k) => !process.env[k]),
    status: rows.get(i.id)?.status ?? "disconnected",
    lastSyncAt: rows.get(i.id)?.last_sync_at ?? null,
    lastError: rows.get(i.id)?.last_error ?? null,
    available: false, // flips to true as each plugin is implemented
  }));
}
