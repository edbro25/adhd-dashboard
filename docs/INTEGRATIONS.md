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

The context (`IntegrationContext`) gives a plugin:
`db`, an injectable `fetch` (so tests can fake the external API), `env`, `redirectUri` (loopback OAuth callback), `now()`,
`getConfig` / `setConfig` / `replaceConfig` (a private JSON blob in the `integrations` table, where tokens live; never in files or logs),
and `setStatus`.

`server/integrations/googleCalendar.ts` is the reference implementation. It covers PKCE OAuth (`googleOAuth.ts`), token refresh,
paginated sync and a `describe()` that returns only non-secret details. `server/googleCalendar.test.ts` shows how to test a plugin
end to end against a fake provider.

## Rules

1. **Optional.** The app must work identically with your integration disconnected or failing. Catch errors and record them in `last_error`.
2. **Least privilege.** Request read-only scopes unless a feature truly needs more.
3. **No silent writes.** Anything that changes external data (send, archive, delete, create) needs an explicit user action each time.
4. **No secrets in the repo.** Add new env var names to `.env.example` with empty values.
5. **Map to projects explicitly.** Let users link resources (repos, calendars, labels) to projects rather than guessing.

## Adding one

1. Create `server/integrations/<id>.ts` exporting an `Integration`.
2. Replace its stub in `registry.ts` with your plugin (`available: true`).
3. That's it for routes: `/api/integrations/:id/connect`, `/callback`, `/sync`, `PATCH /:id` (configure) and `/disconnect` are generic.
   Connected plugins sync every 10 minutes automatically.
4. Add tests that fake the external API through `ctx.fetch`.
