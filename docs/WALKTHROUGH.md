# Walkthrough checklist

A hands-on pass over every feature, in the order you'd use them. Each line: **do this → you should see this**.
Items marked **★** couldn't be checked automatically (they need your eyes, your screen, or a real write to an outside service),
so they're the most valuable ones to try.

Automated coverage: `npm test` (including an end-to-end walk through every API flow) runs in a few seconds.

---

## Phase 1: Dashboard

**Dashboard** (http://localhost:3000)
- [ ] Open it → date, greeting, *Tracked today / Remaining / Score* at the top.
- [ ] Daily goal ring → percent of 180 min; the thin colored bar under it shows today's split by project.
- [ ] **Today's Focus** → names the project furthest behind and a minute count. **Start** begins its timer.
- [ ] **Productivity score** → goal progress (75%) + projects touched (25%), and your goal streak.
- [ ] Project card **Start** → card glows, a floating pill appears at the bottom with a ticking clock.
- [ ] Pill **Pause** → clock stops. **Resume** → continues. **Stop** → pill disappears; the time appears in *Today's activity*.
- [ ] Start a different project while one runs → the first stops automatically (only one timer at a time).
- [ ] Hover a card → ✏️ edit (name, color, daily target, archive). ✨ AI check-in appears when the AI assistant is connected.
- [ ] **Quick add a task** (Recently completed card) → appears on the Tasks page.
- [ ] *Nudges* → e.g. "You haven't worked on Yankee Clipper today", email nudges per project.
- [ ] Reload the page or quit and reopen the app → a running timer keeps running.

**Projects**
- [ ] **New project** → name, color, optional daily target → appears on the dashboard.
- [ ] ↑/↓ arrows reorder; ✏️ edit → **Archive** → moves to *Archived*; **Restore** brings it back.

**Tasks**
- [ ] Add a task (pick the project) → appears under that project.
- [ ] Click the circle → *to do → doing → done*. ★ star → becomes the task shown on the project card.
- [ ] **Completed** tab → finished tasks with "how long ago". 🗑 deletes.
- [ ] **Track** (hover) → starts that project's timer.

**Analytics**
- [ ] **Day / Week / Month / Year / Custom** → totals, average per day, goal days, tasks done, most productive day.
- [ ] Hover a bar → per-project breakdown. **Table** → same numbers as a table. ‹ › move between periods.
- [ ] *Where the time went* and *Daily consistency* (green = goal hit).

**Calendar**
- [ ] Month grid of tracked time; green ring = goal hit. Click a day → that day's panel.

**Settings**
- [ ] Daily goal (e.g. 150) → **Save** → ring and remaining time update. Set it back to 180.
- [ ] Theme **Light / Dark / System**; week starts Monday/Sunday.
- [ ] Notifications: types, quiet hours, **macOS notifications** on/off.
- [ ] *Your data* shows the database path; **Export JSON** downloads everything (no tokens).

## Phase 2: Mac app (menu bar)

- [ ] ★ Menu bar shows the check-mark icon with today's time. `●` = running, `❚❚` = paused, `✓` = goal met.
- [ ] ★ Click it → panel: today's total and goal bar, the Focus suggestion, next calendar event, one-tap project rows, quick task, **Open dashboard**.
- [ ] ★ Click a project row → starts; click again → pauses. The menu bar title updates within a moment.
- [ ] ★ Click outside or press Esc → the panel closes. Right-click the icon → *Open Dashboard / Open in Browser / Launch at Login / Quit*.
- [ ] ★ **Sleep stops the clock**: start a timer, close the lid for 3+ min, open it → the timer is paused at the moment the lid
      closed; a notification and the panel offer **Resume**. Quitting or shutting down does the same.
- [ ] ★ **Away detection**: start a timer, stay away from the keyboard for 10+ min with the Mac awake → on return a notification + panel:
      "You were away N min… Keep / Discard". **Discard** removes exactly that time; the timer keeps going.
      The same prompt shows on the dashboard. (Threshold: Settings → *Away from your Mac*.)
- [ ] ★ **Native notifications**: nudges arrive as macOS notifications (outside quiet hours).
- [ ] **Weekly summary**: Settings → Notifications → *Weekly summary* → **Preview**. The real one arrives Monday after 9:00.
- [ ] Quit from the menu bar → the background server stops too. Open **ADHD Dashboard** from Applications → everything is back.
- [ ] Click **ADHD Dashboard** in the Dock → the dashboard window opens. **⌘W** closes it; the menu bar timer stays.
- [ ] ★ In that window: click an email (opens in your browser), **Export JSON** (lands in Downloads), upload an avatar.
- [ ] Panel → **Open dashboard** → the dashboard opens in its own window and the panel closes. **Esc** closes the panel.

## Phase 3: Integrations

**Google Calendar** (connect one or more accounts first)
- [ ] Integrations → each account green; tick/untick calendars → events update.
- [ ] Dashboard **Upcoming** card → today's/tomorrow's events; ▶ on a linked event starts its project. A meeting nudge appears 15 min before.
- [ ] Calendar page → events on the grid; click a day → *Planned vs. tracked* and a project picker per event (your choice sticks).

**GitHub** (connect a token first)
- [ ] Integrations → GitHub → **Show all** → pick a project for a repo → its commits appear on that project's card.
- [ ] ★ Repo missing from the list? Add it to the token's repository access (or connect a second token), then link it.
- [ ] Project card → *N this week · PRs · issues* line; dashboard → **Development activity** feed.

**Gmail** (connect one or more accounts first)
- [ ] Dashboard **Inbox** card → *Waiting on you* and *Follow up*. Click a subject → opens in the right Gmail account.
- [ ] ★ Check that emails are linked to the right projects; hover a row to change the project.
- [ ] ✓ **Done** (hover) → the thread disappears until a new message arrives.

## Phase 4: AI assistant (add a Claude API key first; email sharing is off by default)

- [ ] Integrations → AI assistant → toggles + **Preview exactly what's sent** (shows the JSON that would go out).
- [ ] ★ Dashboard → **Plan my day** (or **Re-plan**) → 2–5 blocks with a first step each, totalling about your remaining minutes;
      **Start** on a block.
- [ ] ★ Hover a project card → ✨ → **Check in** → status, next action, blockers; **Start N min**.
- [ ] **Delegate** page → describe a task → it works for ~20–30 s → proposals appear with editable text → **Approve / Reject**.
- [ ] ★ Approve a **task** proposal → appears on the Tasks page.
- [ ] ★ **Gmail draft**: on the Gmail row click **Allow drafts** first → Inbox → 🤖 on an email → Delegate →
      approve → it lands in Gmail **Drafts** (never sent).
- [ ] ★ **Calendar block**: Calendar row → **Allow adding events** → approve a block → it appears in Google Calendar.
- [ ] ★ **GitHub issue**: set the token's *Issues* to *Read and write* → approve → issue filed (link shown).
- [ ] Without a permission, approving explains exactly what to enable; fix it and **Try again**.

---

### Known limits (by design, for now)
- Google sign-ins in *Testing* mode expire after 7 days → **Reconnect** (see docs/GOOGLE_CALENDAR.md for the production switch).
- The `.app` is unsigned: it opens fine on the Mac that built it; other Macs need System Settings → Privacy & Security → **Open Anyway** the first time (signing needs an Apple Developer account).
