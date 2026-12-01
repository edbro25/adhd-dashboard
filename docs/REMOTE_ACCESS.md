# Access from anywhere

Open your dashboard on your phone or another computer, with the same data, timers and integrations as on your Mac.
Your Mac stays the server: nothing is copied to the cloud, and it works while the Mac is awake and the app is running.
Remotely you can do everything except **connect accounts** (Google sign-in returns to `127.0.0.1`, which only works on the Mac itself).

Two ways, both checked by the app on every request:

| | Tailscale (recommended) | Cloudflare Tunnel |
|---|---|---|
| Cost | Free | Free, plus a domain (~$10/year) |
| Who can open it | Only your own devices, signed in to Tailscale | Any browser, after Cloudflare's emailed login code |
| Address | `https://your-mac.tailXXXX.ts.net` | `https://dash.yourdomain.com` |
| Setup | ~10 minutes | ~15 minutes |

## Tailscale (free, no domain)

```
phone (Tailscale app) ──► private Tailscale network ──► tailscale serve on your Mac ──► 127.0.0.1:3000
```

- **Private by design**: the address only works on devices signed in to your Tailscale account. To everyone else it doesn't exist.
- **Encrypted end to end** (WireGuard). Tailscale's servers help devices find each other but never see your data.
- **Checked by the app**: Tailscale stamps each request with your signed-in identity, and the app refuses requests without it.
  It also refuses **Tailscale Funnel** (Tailscale's feature for making a link public) and any request for an unknown address.
- **Free**: Tailscale's Personal plan covers this.

### Set up (about 10 minutes)

1. **Mac**: install Tailscale ([tailscale.com/download](https://tailscale.com/download)), open it from the menu bar and **Log in**
   (Google, Apple, Microsoft or GitHub account).
2. **Phone**: install **Tailscale** from the App Store / Play Store and log in with **the same account**. Allow the VPN profile when asked.
3. **Mac**: in Terminal, run once (the app's *Settings → Access from anywhere* shows this command with one-click copy):
   ```bash
   /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 3000
   ```
   (If you installed Tailscale with Homebrew, it's just `tailscale serve --bg 3000`.)
   The first time, it may print a link to **enable HTTPS** for your tailnet: open it, click *Enable*, then run the command again.
   `--bg` keeps it on across restarts.
4. **Settings → Access from anywhere** turns green and shows your address. Open it on your phone (Tailscale on, Wi-Fi off to be sure).
   Tip: *Share → Add to Home Screen* makes it feel like an app.

**Keep the Mac reachable:** it has to be awake. *System Settings → Battery (or Energy) → Options → Prevent automatic sleeping when the display is off*.

**Turn it off:** `…/Tailscale serve reset` (same path as above), or just log out of Tailscale.
**Never use** `tailscale funnel` for the dashboard: it makes the address public. The app refuses Funnel requests anyway.

## Cloudflare Tunnel (your own web address)

```
phone ──► dash.yourdomain.com ──► Cloudflare Access (your login) ──► Cloudflare Tunnel ──► cloudflared on your Mac ──► 127.0.0.1:3000
```

- **Cloudflare Tunnel**: `cloudflared` on your Mac opens an *outbound* connection to Cloudflare. No router setup, no open ports,
  and the server still only listens on `127.0.0.1`.
- **Cloudflare Access**: Cloudflare asks for your login (a one-time code sent to your email) before any request reaches your Mac.
- **Checked twice**: the app verifies Cloudflare's signed login token itself on every remote request (signature, app, expiry).
  If the Access policy were ever deleted or misconfigured, remote requests are refused, not served.
  The tunnel won't even start until Access is configured.
- **Cost**: Cloudflare Tunnel and Zero Trust (up to 50 users) are free, but you need a domain on Cloudflare (about $10/year).
  Cloudflare's free `trycloudflare.com` links can't have a login in front of them, so the app refuses them.

Remotely you can do everything except **connect accounts** (Google sign-in returns to `127.0.0.1`, which only works on the Mac itself).

### Set up (about 15 minutes)

You'll collect four values for the app's `.env` file as you go:

| Value | Where it comes from |
|---|---|
| `CLOUDFLARE_ACCESS_TEAM` | Step 2: your Zero Trust team name |
| `CLOUDFLARE_ACCESS_AUD` | Step 3: the Access application's *Audience (AUD) tag* |
| `CLOUDFLARE_TUNNEL_TOKEN` | Step 4: the tunnel's token |
| `CLOUDFLARE_TUNNEL_HOSTNAME` | Your address, e.g. `dash.yourdomain.com` |

1. **A domain on Cloudflare.** In the [Cloudflare dashboard](https://dash.cloudflare.com), buy one under *Domain Registration*,
   or add a domain you own and switch its nameservers to Cloudflare. Pick a subdomain for the dashboard, e.g. `dash.yourdomain.com`.
2. **Zero Trust.** Open **Zero Trust** in the dashboard sidebar. Choose a **team name** (this is `CLOUDFLARE_ACCESS_TEAM`) and the **Free** plan.
   Cloudflare may ask for a payment method even for the free plan.
3. **Lock the door first: an Access application.** *Access → Applications → Add an application → Self-hosted.*
   - Domain: your subdomain (`dash.yourdomain.com`).
   - Policy: **Allow**, *Include → Emails →* your email address (only you).
   - Login method: **One-time PIN** is fine (Cloudflare emails you a code).
   - Save, then open the application and copy its **Application Audience (AUD) tag** → `CLOUDFLARE_ACCESS_AUD`.
4. **The tunnel.** *Networks → Tunnels → Create a tunnel → Cloudflared.* Name it `adhd-dashboard`.
   Cloudflare shows an install command containing `--token eyJ…`: copy **only the token** → `CLOUDFLARE_TUNNEL_TOKEN`.
   Don't run their install command; the app runs the tunnel itself, only while it's open.
   Then add a **public hostname**: your subdomain → Service **HTTP** → `127.0.0.1:3000`.
5. **Install cloudflared** on your Mac:
   ```bash
   brew install cloudflared
   ```
6. **Add the four values** to the app's settings file, `~/Library/Application Support/ADHD Dashboard/.env`
   (or `.env` in your checkout when running from source):
   ```
   CLOUDFLARE_ACCESS_TEAM=yourteam
   CLOUDFLARE_ACCESS_AUD=…
   CLOUDFLARE_TUNNEL_TOKEN=eyJ…
   CLOUDFLARE_TUNNEL_HOSTNAME=dash.yourdomain.com
   ```
7. **Quit and reopen** ADHD Dashboard (menu bar icon → right-click → Quit). **Settings → Access from anywhere** should turn green.
8. **Try it** on your phone (off Wi-Fi to be sure): open `https://dash.yourdomain.com`, enter the code Cloudflare emails you.
   Tip: *Share → Add to Home Screen* makes it feel like an app.

**Keep the Mac reachable:** it has to be awake. On a desktop or plugged-in laptop: *System Settings → Battery (or Energy) →
Options → Prevent automatic sleeping when the display is off*.

### Good to know

- **The tunnel token is a secret.** Anyone with it could run your tunnel (they'd still hit your Access login, but could take over the address).
  It lives only in your local `.env`. If it leaks: Zero Trust → Tunnels → your tunnel → *Refresh token*, then update `.env`.
- **Turn it off** by removing `CLOUDFLARE_TUNNEL_TOKEN` from `.env` and reopening the app. Delete the tunnel in Cloudflare to remove it completely.
- **Sessions** last 24 hours by default (change under the Access application's settings).
- **What Cloudflare sees:** your traffic passes through Cloudflare's network (encrypted from your phone to Cloudflare and from Cloudflare to your Mac),
  as with any site behind Cloudflare. Nothing is stored there.
- **Status and errors** are in Settings → *Access from anywhere* and in `~/Library/Logs/ADHD Dashboard/server.log` (lines starting with `[remote]`).
