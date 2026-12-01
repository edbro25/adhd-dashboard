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

It can't change anything: no tools, no agent loop, no writing to your calendar, email or GitHub. It returns a fixed format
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

## Not yet

Delegating tasks to agents (drafting replies, filing issues) is the next step. Every action will require an explicit approve/deny,
and nothing will run without it.
