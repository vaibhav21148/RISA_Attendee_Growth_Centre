# CampusFest Growth Center

Attendee-growth command center for a Mumbai college fest (RISA Labs Growth APM assignment, Challenge A).
It has three parts: an analytics dashboard, a campaign and task manager, and an embedded AI growth copilot that answers from the live data.

> Work in progress. The full README (research, assumptions, calculations, prioritisation framework, limitations) comes with the final submission.

## How it works

```
RISA dataset (xlsx) ──► data/raw/*.csv ──► Postgres (source tables, unchanged, deduplicated by stable ID)
                                                │
                     one metrics engine (src/lib/metrics.ts, rules.ts), "as of" any date
                       │                                  │
                 dashboard (/api/metrics)        copilot tools (src/lib/copilot/tools.ts)
                                                          │
                                         Gemini function calling (src/lib/copilot/agent.ts)
                                                          │
                                   drafts ──► user confirms ──► tasks / campaign changes
```

- **One source of numbers.** The dashboard and the copilot call the same engine, so they always agree. Every write bumps a data version and the engine recomputes on the next request.
- **As-of date.** Pick any date from 15 Jan to 20 Apr 2025. Only records up to the end of that IST day are used, and the target version in force on that day applies (the launch plan, then the revised plan from 15 Mar).
- **The copilot never does the arithmetic itself.** It calls tools for figures and a `calculate` tool for maths. It checks the data dictionary before saying something can't be answered. Write actions are only drafts until you confirm them.

### Metric definitions (from the dataset Read-me)

| Metric | Definition |
|---|---|
| Identified people | distinct external people first seen by the date (first-touch campaign) |
| Registered people | distinct external people with a registration created by the date |
| Verified attendees | distinct external people with an admitted + verified check-in; includes 125 walk-ins |
| Show rate | registrants who attended / registrants (1,925 / 2,800 = 68.75%) |
| Cost per attendee | net spend / verified attendees attributed via registration campaign |
| Spend | net posted debits less vendor credits, by activity date |

### Copilot tools

`get_overview`, `get_campaign_performance`, `get_funnel`, `get_trend`, `evaluate_rules` (slide 3 thresholds), `simulate_budget_shift` (slide 1 model: 2x spend = 1.68x sign-ups), `aggregate_records` (flexible counts over raw tables), `calculate`, `get_data_dictionary`, `list_tasks`, `get_recent_changes`, `propose_task`, `propose_task_update`, `propose_campaign_change`.

## Setup

1. `npm install`
2. Create a Postgres database. Supabase's free tier works (see the Supabase section below).
3. Copy `.env.example` to `.env.local`, then fill in `DATABASE_URL`, `GEMINI_API_KEY` and `ADMIN_TOKEN`.
4. Load the data, either way:
   - locally: `npm run seed`
   - or on the deployed app, with nothing installed locally:
     `curl -X POST https://<your-app>.vercel.app/api/admin/seed -H "x-admin-token: <ADMIN_TOKEN>"`

   Both create the schema and load the original RISA dataset. Run either again to reset all data, tasks and chats.
5. `npm run dev`, then open http://localhost:3000.

### Supabase

Create a project in the Mumbai region (`ap-south-1`). Open **Connect**, then **Connection string**, then **Transaction pooler** (port 6543), and use that URI as `DATABASE_URL`, with your database password in place of `[YOUR-PASSWORD]`. The direct connection is IPv6-only on the free tier, which is why the pooler is used.

## Tests

- `npm run check` confirms the engine reproduces numbers computed independently from the original file, for example 2,050 attendees, ₹133.66 per attendee and the per-channel show rates.
- `npm run test:copilot` runs the copilot pipeline offline with a scripted model: the tools, unanswerable fields, draft → confirm → task saved, and a spend edit flowing through to the metrics. It reseeds afterwards.

## Stack

Next.js 16 · Postgres (Supabase) · Gemini via `@google/genai` · Tailwind CSS 4 · Vercel.
