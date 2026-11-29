# CampusFest Growth Center: instructions for Claude Code

The RISA Labs Growth APM assignment, Challenge A (Attendee Growth, Mumbai). It has three parts: an analytics dashboard, a campaign and task manager, and an embedded Gemini copilot that answers from live data.

The full history, decisions, data findings, deployment and to-do list are in the context file imported below. Read it before starting work.

@docs/PROJECT_CONTEXT.md
@AGENTS.md

## Working rules

- **One source of numbers.** Every metric comes from `src/lib/metrics.ts` and `src/lib/rules.ts`. The dashboard (`/api/metrics`) and the copilot tools (`src/lib/copilot/tools.ts`) must call the same functions; never compute a figure in a component or a prompt.
- **Every write goes through `src/lib/mutations.ts`.** It validates, uses a transaction, logs to `change_log` and calls `bumpDataVersion`. Skipping that leaves the analytics stale.
- **Respect the dataset rules:**
  - Use the end of the IST day as the cutoff.
  - Count external people only.
  - Use the latest status version per registration.
  - Count only admitted + verified check-ins, distinct per person.
  - Deduplicate repeated IDs.
  - Never treat anonymous counts (reach, impressions, clicks, sessions, form starts) as people.
- **Copilot behaviour is graded:**
  - Every number comes from a tool, and arithmetic goes through `calculate`.
  - It checks `get_data_dictionary` / `NOT_IN_DATA` before claiming data is missing.
  - Write actions are drafts until the user confirms.
  - Don't add hardcoded answers.
- **Label assumptions.** Anything not in the dataset (per-campaign budgets, planning show rate, what-if outputs) must be labelled as an assumption in the UI and in copilot answers.
- **Never commit secrets.** `.env*` is gitignored except `.env.example`. The production DB password must be URL-encoded (`@` becomes `%40`).
- **Next.js 16.** Read `node_modules/next/dist/docs/` before using framework APIs. Route handlers get `ctx: RouteContext<'/path/[id]'>`, and `params` is a Promise.
- **Lint:** don't call setState synchronously inside `useEffect`; do it in callbacks or `.then`.
- **Vercel Hobby limits:** functions run in `icn1` (Seoul, next to Supabase). Keep each request under 60 s. The copilot budgets 50 s.

## Before every push

```bash
npx tsc --noEmit && npm run lint && npm run check && npm run test:copilot && npm run build
# when changing src/lib/copilot/agent.ts:
python3 scripts/mock-gemini.py &   # then
npm run test:fallback
```

All of these need a local Postgres in `DATABASE_URL` (`.env.local`) seeded with `npm run seed`.

## Useful URLs

- App: https://risa-attendee-growth-centre.vercel.app
- Health: `/api/health`, plus `?deep=1` (query timings), `?models=1` (usable Gemini models), `?gemini=1` (model speed test)
- Copilot answer key: `docs/copilot-test-questions.md`
