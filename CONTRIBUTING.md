# Contributing

Thanks for helping make ADHD Dashboard better. A few principles guide every change:

1. **Calm over clever.** The app exists to reduce cognitive load. New UI must earn its place, and fewer, clearer things beat more things.
2. **Local-first and private.** No telemetry, no required accounts, no network calls from the core. Integrations are opt-in.
3. **Real data only.** Every number shown must be derived from tracked entries or tasks, never estimated.
4. **Small, testable steps.** Business logic lives in `server/` with unit tests, and the UI stays thin.

## Setup

```bash
nvm use         # Node 24 LTS, from .nvmrc
npm install
npm run dev     # http://localhost:3000
npm test
npm run typecheck
```

## Where things go

- New metric or rule → `server/dashboard.ts` or `server/analytics.ts`, with a test in `server/*.test.ts`
- Schema change → **append** a migration in `server/migrations.ts` (never edit a released one)
- New page → `web/src/pages/`, then register it in `App.tsx` and `components/Sidebar.tsx`
- New integration → see [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)

## Pull requests

- Keep PRs focused, and include screenshots for UI changes (dark and light).
- `npm test` and `npm run typecheck` must pass.
- Never commit `.env`, databases, tokens, or personal data. `data/` is git-ignored for a reason.
- Respect `prefers-reduced-motion` and keyboard navigation in new UI.
