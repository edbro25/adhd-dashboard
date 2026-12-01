// Integration plugin contract. Every integration is optional; the core never imports a specific plugin.
// See docs/INTEGRATIONS.md for a walkthrough.

export type IntegrationStatus = "disconnected" | "connecting" | "connected" | "error";

export interface IntegrationScope {
  id: string; // e.g. "calendar.readonly"
  description: string; // shown to the user before connecting
  write?: boolean; // true if the scope can change data in the external service
}

/** Something an integration wants to show on a project card or timeline. */
export interface ActivityItem {
  id: string;
  integrationId: string;
  projectId: number | null;
  title: string;
  url?: string;
  at: number; // epoch ms
  kind: string; // "commit" | "pull_request" | "event" | "email" | ...
}

export interface IntegrationContext {
  /** Read/write this integration's own config blob (tokens are stored here, never in the repo). */
  getConfig<T = Record<string, unknown>>(): T;
  setConfig(patch: Record<string, unknown>): void;
  env: NodeJS.ProcessEnv;
}

export interface Integration {
  id: string; // stable key, e.g. "google-calendar"
  name: string;
  description: string;
  phase: number; // roadmap phase it ships in
  category: "calendar" | "email" | "dev" | "ai";
  scopes: IntegrationScope[];
  /** Env vars the user must set (e.g. OAuth client id). Shown in the UI when missing. */
  requiredEnv: string[];
  /** Begin auth. Returns a URL to open (OAuth) or null when no redirect is needed. */
  connect(ctx: IntegrationContext): Promise<{ authUrl: string | null }>;
  /** OAuth redirect handler. */
  handleCallback?(ctx: IntegrationContext, params: URLSearchParams): Promise<void>;
  disconnect(ctx: IntegrationContext): Promise<void>;
  /** Pull fresh data. Must be idempotent and safe to retry. */
  sync(ctx: IntegrationContext): Promise<{ items: ActivityItem[] }>;
  /** Optional per-project activity for cards (e.g. GitHub commits for a linked repo). */
  projectActivity?(ctx: IntegrationContext, projectId: number): Promise<ActivityItem[]>;
}
