# Google Calendar

Read-only. ADHD Dashboard shows your upcoming meetings and links events to projects.
It compares the time you **scheduled** for a project with the time you **tracked**.
It never creates, edits or deletes events.

## How it works

- **Your own OAuth client.** Data goes directly from Google to your machine. There's no shared app and no middle server.
- **Sign-in:** OAuth 2.0 *installed app* flow with PKCE and a loopback redirect (`http://127.0.0.1:3000/api/integrations/google-calendar/callback`).
- **Scopes:** `calendar.readonly`, plus `openid email` to show which account is connected.
- **Token storage:** tokens live in your local SQLite database (`data/adhd-dashboard.db`). They are never sent to the browser, logged or exported.
- **Sync:** right after connecting, then every 10 minutes, or on demand with **Sync now**.
  Covers 30 days back and 30 days ahead. Recurring events are expanded; cancelled and declined events are skipped.
- **Several Google accounts:** connect as many as you like (**Add another Google account**). Each has its own calendar list, errors and Disconnect.
  If one account's access expires, the others keep syncing, and its events stay until you reconnect it.
  A calendar shared into two of your accounts is shown once.
- **Which calendars:** the ones you've ticked under Integrations, per account. The default is each account's primary calendar plus any you show in Google Calendar.
- **Project links:** an event links automatically when its title contains a project name as a whole word (`"SPAT standup"` → SPAT).
  Override any event on the Calendar page; your choice sticks across syncs.
- **Disconnect:** revokes access at Google and deletes synced events from your machine.

## One-time setup (about 5 minutes)

1. Go to [Google Cloud Console](https://console.cloud.google.com/projectcreate) and create a project (any name, e.g. "ADHD Dashboard").
2. Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) for that project.
3. Open **Google Auth Platform** and configure the consent screen:
   - **Branding:** app name and your email.
   - **Audience:** *External*. Under **Test users**, add **every** Google account whose calendar you'll connect.
     The same OAuth client works for all of them.
4. **Clients → Create client → Application type: Desktop app.** Copy the client ID and client secret.
5. In the project folder, create `.env` (copy `.env.example`) and add:
   ```bash
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   ```
6. Restart the app (`npm run dev`, or quit and reopen the menu bar app).
7. Open **Integrations → Connect Google Calendar**.
   Google will warn that the app isn't verified. That's expected for your own private client, so choose *Continue*.

> **"Testing" mode reconnects:** while your OAuth app's publishing status is *Testing*, Google expires refresh tokens after 7 days.
> The dashboard then shows **Needs attention → Reconnect**. To avoid that, set the app to *In production* under **Audience**.
> For a personal app that only you use, Google doesn't require verification to do this.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET" | Add both to `.env`, then restart the server |
| Google says `redirect_uri_mismatch` | The client must be type **Desktop app** (web clients need registered redirect URIs) |
| Google says `access_denied` / "app not verified" with no Continue | Add your account under **Audience → Test users** |
| Port isn't 3000 | Set `APP_URL=http://127.0.0.1:<port>` in `.env` so the redirect matches |
| "Google access expired" | Click **Reconnect** (see the Testing-mode note above) |
| Adding a second account just reconnects the first | On Google's account picker, choose **Use another account**. You may need to sign in to it in your browser first |
| "Access blocked" for the second account | Add that account under **Audience → Test users** |

## Adding events (for delegated tasks, optional)

**Allow adding events** on a Calendar account adds the `calendar.events` permission so approved focus blocks can be created on your
primary calendar. Nothing is ever added without your approval.
