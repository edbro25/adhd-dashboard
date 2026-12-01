# Security

## Model

- The server binds to **127.0.0.1 only**. Nothing is reachable from your network.
- All data is stored in a local SQLite file (`data/adhd-dashboard.db` by default), which is git-ignored.
- There is no authentication in Phase 1, because only processes on your own machine can reach the API.
  If you ever expose the port (for example via a tunnel), anyone who can reach it can read and change your data.
  Don't do that until optional auth lands.

## Secrets

- API credentials (OAuth client IDs and secrets, AI provider keys) belong in `.env`, never in code or commits. `.env.example` documents the names only.
- OAuth tokens obtained by integrations are stored in the local database (`integrations.config`), not encrypted at rest.
  Protect the `data/` folder like any other private file. Tokens are never sent to the browser, logged, or included in the JSON export.
- OAuth uses PKCE and a one-time `state` value, and the callback is only reachable on `127.0.0.1`.
- Integrations request the **minimum scopes** they need and are read-only by default.
  Any write action (sending email, creating events, running an AI agent action) requires an explicit, per-action user approval.

## Reporting a vulnerability

Please open a private security advisory on GitHub ("Security" → "Report a vulnerability") rather than a public issue.
We aim to respond within 7 days.
