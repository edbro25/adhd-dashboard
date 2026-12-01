# Gmail

Read-only. ADHD Dashboard surfaces the few emails that need you, links them to projects and reminds you to follow up.
It **never sends, archives, deletes, labels or marks anything as read**. It only holds the `gmail.readonly` scope.

## What it stores

Thread **metadata** from the last 14 days: subject, sender name, date, message count, Gmail labels (unread, important, starred, inbox),
and Gmail's short preview snippet (about 200 characters). **Message bodies and attachments are never fetched or stored.**
Everything stays in your local database. Disconnecting an account deletes its threads and revokes access at Google.

Promotions, Social, Forums, Chats, Spam and Trash are skipped.

## The two lists

- **Waiting on you:** someone else wrote last, it's in your inbox, it isn't automated mail (no-reply senders, notifications,
  anything with an unsubscribe link), **and** it's linked to a project, starred, or marked Important by Gmail.
- **Follow up:** you wrote last, someone else is on the thread, and nobody has replied for 3+ days.

**Done** (✓ on hover) hides a thread until a new message arrives in it. Clicking a subject opens the thread in Gmail, in the right account.
Project cards show "N emails waiting on you", and a nudge appears for projects with emails waiting. Turn it off under Settings → Notifications.

## Project links

An email links to a project when its subject or sender name mentions the project as a whole word ("Walmart pricing" → Walmart).
Hover a row on the dashboard's Inbox card to pick a different project. Manual choices stick.

## Connect (uses the Google Cloud project you set up for Calendar)

1. **Enable the Gmail API** in the same project: [Gmail API → Enable](https://console.cloud.google.com/apis/library/gmail.googleapis.com).
2. **Test users:** under Google Auth Platform → **Audience → Test users**, make sure **every address you'll connect** is listed.
3. In ADHD Dashboard: **Integrations → Gmail → Connect Gmail**. Pick the account, click *Continue* past "unverified app",
   and make sure the Gmail permission is **ticked**.
4. For each extra address: **Add another Google account**, and choose *Use another account* on Google's picker.

No new credentials are needed: it uses the same `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` as Calendar.

> **Reconnecting every 7 days:** `gmail.readonly` is a *restricted* scope. While your Google app is in **Testing** mode, Google expires access after 7 days
> and the dashboard shows **Reconnect**. Switching the app to *In production* should avoid that for personal use, though Google will keep showing
> the "unverified app" warning (not yet verified with restricted scopes). Formal verification of restricted scopes requires a paid
> security assessment and is meant for apps used by the public.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "The Gmail API isn't enabled" | Step 1, then **Sync now** |
| "Access blocked" for an address | Add it under Audience → Test users |
| An email you expected isn't in "Waiting on you" | It needs a project link, a star, or Gmail's Important marker. Star it in Gmail, or link it to a project |
| A newsletter shows up | Click ✓ Done. It stays hidden until it gets a new message |

## Drafts (for delegated tasks, optional)

**Allow drafts** on a Gmail account adds the `gmail.compose` permission so approved delegated replies can be saved to your Drafts.
The app still never sends: you open the draft and send it yourself. Enable the same Gmail API; no extra Cloud setup is needed.
