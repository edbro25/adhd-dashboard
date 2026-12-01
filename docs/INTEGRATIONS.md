# Writing an integration

Integrations are optional plugins that live in `server/integrations/`. The core never imports a specific plugin.
It only talks to the registry, so you can add, remove or disable one without touching anything else.

## The contract

See `server/integrations/types.ts`. An integration provides:

| Member | Purpose |
|---|---|
| `id`, `name`, `description`, `category`, `phase` | Shown on the Integrations page |
| `scopes` | What it will access. Shown to the user **before** connecting. Mark write scopes `write: true`. |
| `requiredEnv` | Env vars needed (e.g. `GITHUB_CLIENT_ID`). The UI reports which are missing. |
| `connect(ctx)` | Starts auth. Returns an OAuth URL to open, or `null`. |
| `handleCallback?(ctx, params)` | Completes OAuth and stores tokens with `ctx.setConfig`. |
| `disconnect(ctx)` | Revokes tokens where possible and clears config. |
| `sync(ctx)` | Pulls fresh data and returns `ActivityItem[]`. Must be idempotent. |
| `projectActivity?(ctx, projectId)` | Items to show on a project card (e.g. recent commits for linked repos). |

`ctx.getConfig()` and `ctx.setConfig()` persist to the `integrations` table in the user's local database. Tokens never go in files or logs.

## Rules

1. **Optional.** The app must work identically with your integration disconnected or failing. Catch errors and record them in `last_error`.
2. **Least privilege.** Request read-only scopes unless a feature truly needs more.
3. **No silent writes.** Anything that changes external data (send, archive, delete, create) needs an explicit user action each time.
4. **No secrets in the repo.** Add new env var names to `.env.example` with empty values.
5. **Map to projects explicitly.** Let users link resources (repos, calendars, labels) to projects rather than guessing.

## Adding one

1. Create `server/integrations/<id>.ts` exporting an `Integration`.
2. Replace its stub in `registry.ts` and set `available: true` in `listIntegrations` for implemented plugins.
3. Add routes for `connect` / `callback` / `disconnect` / `sync` (Phase 3 adds generic ones under `/api/integrations/:id/*`).
4. Add tests that mock the external API.
