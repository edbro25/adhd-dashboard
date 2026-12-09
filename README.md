# ADHD Dashboard

**A local-first productivity command center for people juggling many projects.**

**[Try the live demo](https://edbro25.github.io/adhd-dashboard/demo/)** (runs in your browser with sample data) ·
**[Download for Mac](https://github.com/edbro25/adhd-dashboard/releases/latest)** ·
[Website](https://edbro25.github.io/adhd-dashboard/)

ADHD Dashboard answers one question every time you open it: *what should I work on right now?*
Track time across your projects with one click and see progress toward a combined daily goal.
Get gentle nudges toward whatever you've neglected. Everything runs on your own machine. Your data stays there unless you connect an integration or ask the optional AI assistant for help, and then only what you allow.

- **One-click timers** per project. Start, pause, resume, stop. Only one timer runs at a time, and it survives restarts.
- **A combined daily goal** (default 3 hours across *all* projects) with live progress, time remaining and a celebration when you hit it.
- **Today's Focus** recommends which project to work on next and for how long, based on what you've actually tracked today.
- **Project cards** show today, week, month and lifetime time, the current task and last activity.
- **Tasks** per project, with a "current task" that shows on the card.
- **Analytics**: day, week, month, year and custom ranges, all computed from real tracked time, never estimated.
- **Nudges** ("You haven't worked on X today", "30 minutes to your goal") with quiet hours and per-type toggles.
- **Dark mode by default**, light mode optional.
- **Private by design**: one SQLite file on your disk, an API bound to `127.0.0.1`, no accounts, no telemetry.

## Quick start

Requires **Node.js 24 LTS** (the repo includes an `.nvmrc`, so with nvm just run `nvm use`).

```bash
git clone https://github.com/edbro25/adhd-dashboard.git
cd adhd-dashboard
nvm use        # Node 24, from .nvmrc
npm install
npm run dev
```

Open **http://localhost:3000**. On first run the app creates five example projects with ~10 weeks of sample history so every chart has something to show.
Remove the sample data any time in **Settings → Your data** (your own tracked time is never touched).

### Daily use (production mode)

```bash
npm run build
npm start          # serves the dashboard and API together on http://localhost:3000
```

### Menu bar app (macOS)

A menu bar icon shows today's total. Click it for a compact panel with one-tap timers and quick task entry.
It pauses the timer when the Mac sleeps or shuts down, warns you when you step away mid-timer, and sends a weekly summary. The built app is self-contained, with Node and the server inside.
Download it from [Releases](https://github.com/edbro25/adhd-dashboard/releases/latest) (Apple silicon; first launch: System Settings → Privacy & Security → **Open Anyway**), or build it yourself.
Building it needs Rust (`brew install rustup && rustup default stable`):

```bash
npm run app:build && npm run app:install   # builds it, then installs into /Applications
```

See [docs/MACOS.md](docs/MACOS.md).

### Configuration

Copy `.env.example` to `.env` to change ports, the database location, or to start without sample data (`SEED_SAMPLE_DATA=false`).
Your goal, theme, notifications and projects are configured in the app.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite on :3000 plus the API on :3011 with hot reload |
| `npm run build` | Type-check and build the UI into `dist/` |
| `npm start` | Serve the built UI and API on :3000 |
| `npm test` | Unit tests (timer state machine, day math, analytics, Today's Focus) |
| `npm run seed` | **Wipe** the database and reload sample data |
| `npm run app:dev` | Run the macOS menu bar app (debug) |
| `npm run app:build` | Build `ADHD Dashboard.app` |
| `npm run site:build` | Build the website and in-browser live demo into `site-dist/` |
| `npm run site:preview` | Serve `site-dist/` like GitHub Pages does, on :4173 |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): stack, data model, local-first design, how Today's Focus and the score work
- [macOS menu bar app](docs/MACOS.md)
- [Access from anywhere](docs/REMOTE_ACCESS.md): open the dashboard on your phone, privately, with Tailscale (free) or a Cloudflare Tunnel
- [Walkthrough checklist](docs/WALKTHROUGH.md): every feature, step by step
- [Google Calendar](docs/GOOGLE_CALENDAR.md) · [GitHub](docs/GITHUB.md) · [Gmail](docs/GMAIL.md) · [AI assistant](docs/AI.md)
- [Roadmap](docs/ROADMAP.md): Phase 1 → macOS menu bar → integrations → AI assistant ✅
- [Writing an integration](docs/INTEGRATIONS.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Privacy

Your productivity data is yours. It lives in one SQLite file: `data/adhd-dashboard.db` when you run from source (git-ignored), or `~/Library/Application Support/ADHD Dashboard/` for the Mac app. The server only listens on localhost (optional remote access goes through Tailscale or a Cloudflare Tunnel, only for you).
Integrations are opt-in and read-only by default. They will never send, archive or delete anything without your explicit approval.

## License

[MIT](LICENSE)
