# GitHub

Read-only. ADHD Dashboard shows recent development activity for each project: commits, pull requests and issues from the repositories you link.
It never writes to GitHub.

## Why a token, not "Sign in with GitHub"

GitHub's OAuth apps can't ask for read-only access to private repositories.
The only scope that covers them, `repo`, also grants full write access.
A **fine-grained personal access token** can be limited to *read-only* and to *the repositories you pick*. It also needs no app registration,
so it's both safer and simpler for a local app.

## Connect (about 2 minutes)

1. Open [GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token](https://github.com/settings/personal-access-tokens/new).
2. **Token name:** `ADHD Dashboard`. **Expiration:** up to a year. You'll paste a new token when it expires.
3. **Resource owner:** your account, or an organization whose repos you want. Use one token per owner (add more as extra accounts).
   Some organizations require an admin to approve fine-grained tokens.
4. **Repository access:** *Only select repositories* (recommended) or *All repositories*.
5. **Permissions → Repository permissions:**
   - **Contents:** Read-only (commit history)
   - **Issues:** Read-only
   - **Pull requests:** Read-only
   - **Metadata:** Read-only, added automatically. Leave everything else at *No access*.
6. **Generate token**, copy it (it starts with `github_pat_`), and paste it into **Integrations → GitHub → Connect**.

## How it works

- **Repositories:** every repo the token can see is listed under its account. A repo whose name contains a project's name links automatically
  (`walmart-agent` → Walmart). Pick or change the project for any repo, or choose *Not linked*. Your choices stick.
- **Only linked repos are synced.** For each, it fetches the last 30 days: commits on the default branch, pull requests (open, closed and merged) and issues.
  This runs every 10 minutes (about 3 API calls per repo; GitHub allows 5,000 an hour).
- **Project cards** show commits this week, open PRs and open issues; click the line for the latest item.
  The dashboard's **Development activity** feed lists the newest items across projects.
- **Multiple accounts or orgs:** add one token each. A repo visible to two tokens is synced once.
- **Storage:** the token sits in your local database (`integrations.config`). It's never sent to the browser, logged or exported.
- **Disconnect** removes that account's repos and activity from your machine.
  Also delete the token on GitHub (Settings → Developer settings → Personal access tokens) so it can't be used again.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "GitHub rejected the token" | It expired or was deleted. Generate a new one and add it again (same account, it replaces the old one) |
| A repo is missing | The token doesn't include it. Edit the token's repository access on GitHub, then **Sync now** |
| Org repos missing | Make a token with that organization as *Resource owner*. The org may need to approve it |
| No commits shown | Only the default branch is read. Check the commits are within 30 days |
| "rate limit reached" | It retries automatically on the next sync |

## Filing issues (for delegated tasks, optional)

To let approved delegated tasks file issues or comments, edit your token on GitHub and set **Issues** to **Read and write** for the repos you want.
Nothing is written without your approval. If the permission is missing, approving says so; fix it and click **Try again**.
