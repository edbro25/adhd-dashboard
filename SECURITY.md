# Security

## Model

- The server binds to **127.0.0.1 only**. Nothing is reachable from your network.
- All data is stored in a local SQLite file (`data/adhd-dashboard.db` by default), which is git-ignored.
- The local server has no login of its own, because only processes on your own machine can reach it.
  Don't expose the port yourself (port forwarding, a plain tunnel): anyone who can reach it can read and change your data.
- **Remote access** is built in instead ([docs/REMOTE_ACCESS.md](docs/REMOTE_ACCESS.md)), two ways:
  **Tailscale Serve** (only your signed-in devices; the app requires Tailscale's identity header and refuses Funnel), or a
  **Cloudflare Tunnel** behind Cloudflare Access (the app verifies Cloudflare's signed login token on every request, and the tunnel
  only starts once Access is configured). Requests for any other host name are refused, which also blocks DNS-rebinding attacks.

## Secrets

- API credentials (OAuth client IDs and secrets, AI provider keys) belong in `.env`, never in code or commits. `.env.example` documents the names only.
- OAuth tokens obtained by integrations are stored in the local database (`integrations.config`), not encrypted at rest.
  Protect the `data/` folder like any other private file. Tokens are never sent to the browser, logged, or included in the JSON export.
- OAuth uses PKCE and a one-time `state` value, and the callback is only reachable on `127.0.0.1`.
- Integrations request the **minimum scopes** they need and are read-only by default.
  Any write action (sending email, creating events, running an AI agent action) requires an explicit, per-action user approval.

## AI assistant

The AI assistant is the only feature that sends dashboard data off your machine, to Anthropic's API under your own key.
It is off without a key, sends only when you click, sends only the sources you allow (see the preview in Integrations),
never sends email bodies, and has no tools: it can't change anything. See [docs/AI.md](docs/AI.md).

**Delegation** gives Claude read-only tools plus *proposal* tools. Proposals are stored, shown in full, and carried out by the app only after
you approve each one. Write permissions (Gmail drafts, Calendar events, GitHub Issues) are separate opt-ins per account and are never used
without an approval. Gmail access never includes sending.

## Reporting a vulnerability

Please open a private security advisory on GitHub ("Security" → "Report a vulnerability") rather than a public issue.
We aim to respond within 7 days.
