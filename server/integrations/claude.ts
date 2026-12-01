// AI assistant connection: stores the user's Claude API key (or uses ANTHROPIC_API_KEY) and which data sources
// may be sent. Nothing is sent until the user asks for a briefing or check-in.
import { checkKey, spendThisMonth } from "../ai/assistant";
import { OAuthError } from "./googleOAuth";
import type { Integration, IntegrationContext } from "./types";
import type { AiSources } from "../../shared/types";

export const DEFAULT_SOURCES: AiSources = { tasks: true, calendar: true, email: false, github: true };

interface Config {
  apiKey?: string;
  sources?: Partial<AiSources>;
}

export function aiSettings(ctx: IntegrationContext): { apiKey: string | null; keySource: "saved" | "env" | null; sources: AiSources } {
  const cfg = ctx.getConfig<Config>();
  const env = ctx.env.ANTHROPIC_API_KEY;
  return {
    apiKey: cfg.apiKey ?? env ?? null,
    keySource: cfg.apiKey ? "saved" : env ? "env" : null,
    sources: { ...DEFAULT_SOURCES, ...(cfg.sources ?? {}) },
  };
}

export const claude: Integration = {
  id: "claude",
  name: "AI assistant (Claude)",
  category: "ai",
  phase: 4,
  available: true,
  description: "Plans your day and checks in on projects using Claude. Opt-in: nothing is sent until you ask, and you choose which data goes.",
  scopes: [
    { id: "projects", description: "Project names, daily targets and tracked minutes (always)" },
    { id: "tasks", description: "Task titles (optional)" },
    { id: "calendar", description: "Calendar event titles and times (optional)" },
    { id: "email", description: "Email subjects and sender names, never bodies (optional, off by default)" },
    { id: "github", description: "Commit, PR and issue titles (optional)" },
  ],
  requiredEnv: [],

  async connect(ctx, opts) {
    const key = opts?.token;
    if (!key) throw new OAuthError("Paste a Claude API key to connect.", "bad_request");
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new OAuthError("That doesn't look like a Claude API key. It should start with sk-ant-.", "bad_request");
    await checkKey({ apiKey: key, fetch: ctx.fetch });
    ctx.setConfig({ apiKey: key });
    ctx.setStatus("connected");
    return { authUrl: null };
  },

  async disconnect(ctx) {
    const { sources } = aiSettings(ctx);
    ctx.replaceConfig({ sources }); // forget the key, keep the privacy choices
    ctx.setStatus(ctx.env.ANTHROPIC_API_KEY ? "connected" : "disconnected");
  },

  async sync() {
    return { items: 0 }; // nothing to pull; the assistant only runs when asked
  },

  describe(ctx) {
    const s = aiSettings(ctx);
    return {
      account: s.apiKey ? `API key …${s.apiKey.slice(-4)}${s.keySource === "env" ? " (from ANTHROPIC_API_KEY)" : ""}` : null,
      ai: { sources: s.sources, keySource: s.keySource, spendThisMonthUsd: spendThisMonth(ctx.db, ctx.now()) },
    };
  },

  async configure(ctx, body) {
    const incoming = body.sources as Partial<AiSources> | undefined;
    if (!incoming || typeof incoming !== "object") throw new OAuthError("sources is required", "bad_request");
    const sources = { ...aiSettings(ctx).sources };
    for (const k of Object.keys(DEFAULT_SOURCES) as (keyof AiSources)[]) if (typeof incoming[k] === "boolean") sources[k] = incoming[k]!;
    ctx.setConfig({ sources });
  },
};
