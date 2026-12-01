// Integration plugin contract. Every integration is optional; the core never imports a specific plugin.
// See docs/INTEGRATIONS.md for a walkthrough.
import type { DB } from "../db";

export type IntegrationStatus = "disconnected" | "connecting" | "connected" | "error";

export interface IntegrationScope {
  id: string; // e.g. "calendar.readonly"
  description: string; // shown to the user before connecting
  write?: boolean; // true if the scope can change data in the external service
}

export type Fetch = typeof fetch;

export interface IntegrationContext {
  db: DB;
  /** Injected so tests can mock the external API. */
  fetch: Fetch;
  env: NodeJS.ProcessEnv;
  /** Absolute URL the OAuth provider redirects back to (loopback, this machine only). */
  redirectUri: string;
  /** This integration's private config blob in the local DB. Tokens live here and never leave the server. */
  getConfig<T extends object = Record<string, unknown>>(): T;
  setConfig(patch: Record<string, unknown>): void;
  replaceConfig(next: Record<string, unknown>): void;
  setStatus(status: IntegrationStatus, error?: string | null): void;
  now(): number;
}

export interface SyncResult {
  items: number; // how many records were written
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
  /** false = descriptor only ("coming soon"). */
  available: boolean;
  /** Begin auth. Returns a URL to open (OAuth) or null when no redirect is needed. */
  /**
   * OAuth plugins return an auth URL to open (`account` pre-selects one when reconnecting).
   * Token plugins (e.g. GitHub fine-grained tokens) receive `token`, validate and store it, and return authUrl: null.
   */
  connect(ctx: IntegrationContext, opts?: { account?: string; token?: string; upgrade?: "drafts" | "events" }): Promise<{ authUrl: string | null }>;
  /** OAuth redirect handler. */
  handleCallback?(ctx: IntegrationContext, params: URLSearchParams): Promise<void>;
  /** Disconnect one account (multi-account plugins) or everything when `account` is omitted. */
  disconnect(ctx: IntegrationContext, opts?: { account?: string }): Promise<void>;
  /** Pull fresh data. Must be idempotent and safe to retry. */
  sync(ctx: IntegrationContext): Promise<SyncResult>;
  /** Safe, non-secret details for the UI (account name, calendar list…). Never return tokens. */
  describe?(ctx: IntegrationContext): Record<string, unknown>;
  /** Optional settings the UI can change (e.g. which calendars to sync). */
  configure?(ctx: IntegrationContext, body: Record<string, unknown>): Promise<void>;
}
