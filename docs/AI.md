# AI assistant

Optional. Uses **Claude** to plan your day and check in on projects.
It's the only part of ADHD Dashboard that sends your data off your computer, so it's **off until you add a key**,
sends **only when you click**, and lets you see **exactly what goes**.

## What it does

- **Plan my day** (dashboard): 2–5 focus blocks for the rest of today, each with a project, minutes, the very first step and why.
  It works around meetings ("after 14:00") and lists up to three heads-ups (people waiting, follow-ups). Each block has **Start**.
  The plan is kept for the day; **Re-plan** makes a new one from what's happened since.
- **Check in** (✨ on a project card): two sentences on where that project stands, the single next action, anything in the way,
  and how long to spend. **Start** begins the timer.

Plan my day and Check in can't change anything: no tools, no writing to your calendar, email or GitHub.
(Delegation, below, can *propose* changes, which only happen after you approve each one.) It returns a fixed format
the app validates, and any project name it invents is dropped.

## What gets sent

Every request contains the same object you see under **Integrations → AI assistant → Preview exactly what's sent**:

| Always | Optional (toggles) |
|---|---|
| Date and time, daily goal, minutes tracked today, streak | **Task titles** (on): current and open tasks per project |
| Per project: name, daily target, minutes today and last 7 days, when you last worked on it, open-task and waiting-email *counts*, GitHub *counts* | **Calendar** (on): today's and tomorrow's event titles and times |
| | **GitHub** (on): recent commit, PR and issue titles |
| | **Email** (**off**): subjects and sender names of emails waiting on you or needing follow-up. Never bodies or previews |

A **check-in** sends the same shape, filtered to that one project.

Requests go to Anthropic's API under your own key and account, so Anthropic's commercial terms and data-retention policy for API use apply.
Nothing is sent in the background.

## Set up

1. Create a key at [Claude Console → API keys](https://console.anthropic.com/settings/keys). API use is pay-as-you-go, so add a little credit.
2. **Integrations → AI assistant**: paste the key. It's validated with a free models lookup and stored only in your local database.
   (Alternatively set `ANTHROPIC_API_KEY` in `.env`.)
3. Pick which sources to allow, check the preview, then use **Plan my day** on the dashboard.

## Model and cost

- **Claude Opus 5.5** (`claude-opus-5-5`) at **medium** effort with structured JSON output. If a safety classifier declines a request,
  the API retries it on a fallback model automatically (`fallbacks: "default"`).
- A plan typically uses a few thousand input tokens and under a thousand output tokens: **a few cents**. Each result shows its cost,
  and the AI card shows **spent this month**, calculated at list price ($4 per million input tokens, $20 per million output tokens).
- **Remove key** forgets it locally. Also delete it in Claude Console if you won't use it again.

## Delegate (agent tasks with approval)

**Delegate** (sidebar) takes a task in plain words, for example "Reply to Jane: numbers by Thursday, and add a task to send them",
or **Delegate** (🤖) on an email in the Inbox card. Claude works through it on your Mac:

1. **It reads** what it needs through read-only tools: projects, tasks, calendar, the emails waiting on you (and, to write a reply,
   the text of *that* thread, with quoted history removed), and linked GitHub activity. Each source follows the same toggles as above.
2. **It proposes** actions with their full content. It can't perform anything itself.
3. **You approve** each one, editing the text first if you like, or reject it. Only then does the app carry it out:

| Action | What happens on approval | Permission needed (opt-in) |
|---|---|---|
| New / updated task | Added in ADHD Dashboard | none |
| Gmail draft | Saved to your Gmail **Drafts**, in the right thread. **Never sent**: you send it yourself | Gmail row → **Allow drafts** (adds `gmail.compose`) |
| GitHub issue or comment | Filed on the linked repo | Token's **Issues** permission → *Read and write* |
| Calendar focus block | Added to your primary calendar | Calendar row → **Allow adding events** (adds `calendar.events`) |

If a permission is missing, approving fails with exactly what to enable; fix it and click **Try again**.
Every task shows **what it looked at** (each tool call) and what it cost. Pending approvals appear on the dashboard and as a badge on **Delegate**.

How it's built: the agent loop runs locally via the Claude API tool runner (Claude Opus 5.5, medium effort, at most 10 steps and 6 proposals per task).
Your tokens and the conversation stay on your machine; only the requests themselves go to Anthropic's API.
Content from emails and issues is treated as data. Even if an email says "do X", the worst it can do is make Claude *propose* something you then reject.
