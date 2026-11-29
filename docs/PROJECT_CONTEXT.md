# Project context: CampusFest Growth Center (RISA Labs Growth APM assignment)

This is the full history of the project so far: the brief, the strategy, the data findings, the architecture, the deployment, the problems hit and their fixes, and what is left. Read it before changing anything. `CLAUDE.md` holds the short version and the working rules.

Last updated: 29 Nov 2026, at commit `f086477` plus this file.

---

## 1. The assignment (RISA Labs, IIT Bombay placement, Growth APM)

You run growth for a major college fest in a Tier 1 Indian city. We chose **Challenge A, Attendee Growth**, in **Mumbai**: maximise people who actually attend.

**Deliverables**
1. **A three-slide PDF**, with the author's name on slide 1:
   - Slide 1: "How high can you aim?", a funnel model with base and stretch.
   - Slide 2: "Where will you place your bets?", five ranked ideas with contribution, budget, KPIs and what to avoid.
   - Slide 3: "How will you know what's working?", leading indicators and scale/change/stop thresholds.
   - **Done** by the user (deck by Priyanshu Gehlot). One fix is still pending; see §3.
2. **A working product**:
   - An analytics dashboard: funnel, targets vs actuals, conversion, budgets, projections.
   - A campaign and task management tool, where changes must persist and update the analytics.
   - An **embedded AI chatbot**:
     - It must answer from live app data, not generic knowledge, and do calculations reliably.
     - It must diagnose, recommend scale/change/stop, and turn insights into tasks **with user confirmation**.
     - It must admit when the data can't answer.
     - It must handle follow-ups and **changed data**.
     - RISA explicitly rejects decorative chatbots and hardcoded responses.
3. **A README** (extra credit): research, assumptions, detailed calculations, sources, prioritisation framework, setup, tools, limitations.

**Grading weights**

| Area | Weight |
|---|---|
| Ambition and quantitative reasoning | 20% |
| Ideas and prioritisation | 20% |
| Experimentation and adaptability | 15% |
| **Dashboard and management functionality** | **20%** |
| **AI chatbot utility** | **20%** |
| Communication | 5% |

RISA says it may test the product by changing campaign data or constraints and asking questions, and that the chatbot will be tested on unfamiliar questions, changed data, calculations, and knowing when the data can't answer.

The original brief is the PDF "IIT Bombay – RISA Labs Growth APM Assignment". The dataset is `data/Attendee_Dataset_original.xlsx`.

---

## 2. The strategy deck (user's, "CampusFest_Mumbai_Growth_Strategy_Priyanshu.pdf")

**Slide 1.** 4,236 verified attendees on the same ₹3L budget: 2.1x the last edition, capped by the venue, not by demand.

| Funnel stage | Last edition | Base | Stretch |
|---|---|---|---|
| Reach (platform-reported) | 6.66 lakh | 7.15 lakh | 8.91 lakh |
| Identified people | 3,625 | 4,261 | 5,789 |
| Registrations | 2,800 | 3,448 | 4,533 |
| Show rate | 69% | 75% | 85% |
| Verified attendees | 2,050 | 2,711 | 4,236 |
| Cost per attendee | ₹134 | ₹111 | ₹71 |
| Peak day vs 3,500/day venue | 41% | 54% | 85% |

- **Base** comes from reallocation only: ₹82k moves out of paid social and creators into partnerships, referrals and reps. It uses diminishing returns of **2x spend = 1.68x sign-ups**, i.e. elasticity log(1.68)/log(2) ≈ 0.748.
- **Stretch** adds five levers: partnerships +213, reps +108, squad-pass referrals +543, ₹99 refundable deposit +385, walk-in booths +275.
- **Audience ranking:**

| Audience | Show rate | ₹ per attendee | Rank |
|---|---|---|---|
| Partner-college clubs | 86% | ₹81 | P1 |
| Friends of registrants | 79% | ₹69 | P1 |
| Campus reps | 75% | ₹108 | P2 |
| Organic search | 78% | ₹72 | P2 |
| Communities | 83% | ₹97 | P3 |
| Cold Instagram | 50% | ₹295 | P4 |
| Schools, working pros | — | — | No |

- **Why Mumbai:** 7 lakh+ University of Mumbai students, 442 colleges, and Mood Indigo's footfall.

**Slide 2.** Five bets, scored as extra attendees × confidence (High 0.9, Med-high 0.8, Med 0.6, Low 0.4):

| Bet | Extra attendees | Budget | Score |
|---|---|---|---|
| 1. College contingents (MoUs) | +537 | ₹70k | 483 |
| 2. Squad Pass referrals | +793 | ₹45k | 476 |
| 3. Show-up guarantee (₹99 deposit + WhatsApp) | +385 | ~₹10k | 231 |
| 4. Ambassador league (60 reps) | +259 | ₹65k | 207 |
| 5. Walk-in booths | +275 | — | 110 |

- **Avoid:** broad paid social and flat-fee creators, a celebrity headliner, and email nurture.

**Slide 3.** Rules per bet, and guardrails:
- **Guardrails for every channel:** pause at more than ₹200 per attendee, below 55% show rate, or above 5% opt-outs.
- **Pacing:** stretch needs 873 sign-ups by end M4 and 2,436 by end M5. Being 10% behind for 2 weeks means shifting P4 budget to P1.

| Bet | Scale | Change | Stop |
|---|---|---|---|
| 1. College contingents | ≥20 sign-ups/college | 10–20 | <10 after 3 weeks |
| 2. Squad Pass referrals | ≥25% referral share and referred show ≥75% | 15–25% | <15% or >5% duplicates |
| 3. Show-up guarantee | sign-up drop ≤10% and reconfirm ≥85% | drop 10–20% | drop >20% |
| 4. Ambassador league | top quartile ≥2/week | 0.5–1/week | <0.5/week |
| 5. Walk-in booths | forecast <80% of capacity: open passes | 80–90%: timed entry | ≥90%: close walk-ins |

---

## 3. Data findings (verified)

**Deck numbers reconcile exactly with the dataset:**
- Totals: reach 666,297; spend ₹2,74,000; 3,625 identified; 2,800 registered; 2,050 verified attendees.
- Rates: show rate 68.75% (1,925 of 2,800); ₹133.66 per attendee; peak day 1,430 = 40.9%.
- All seven channels' show rates and ₹ per attendee match.

**Fix still needed in the deck:** "Email openers attended 32% vs 64%" is confounded, because emails went mostly to non-registrants, and 64% couldn't be reproduced. The fair comparison among registrants is **openers 68.9% vs non-openers 69.2%**: opening made no difference. The deck should say that.

**Walk-ins:** 2,050 = 1,925 registrants who attended + 125 walk-ins. In the stretch case, 4,533 × 85% = 3,853, so about 383 come from walk-ins and booths. The README should state this.

**Dataset rules** (from its Read-me / field guide), all implemented:
- A date means the end of that IST day (+05:30), and nothing later is visible.
- Use the latest status version per registration as of the date.
- Count external people only; internal, staff and test identities (60) are excluded.
- Deduplicate exact repeated IDs, which are import retries: 2 daily rows, 4 history rows and 20 check-ins were removed.
- Only admitted + verified check-ins count as attendance, distinct per person. 80 records are denied, pending or unverified.
- Daily reach, impressions, clicks, sessions and form starts are anonymous counts, not people, so summed reach is not unique.
- Spend is net of vendor credits (4 negative rows).
- Targets change: the "Attendee launch plan" applies from 15 Jan (1,800 attendees / 2,800 registrations / 3,200 identified / ₹2.4L), and the "Attendee revised plan" from 15 Mar (2,200 / 3,200 / 3,600 / ₹3L).
- Attribution is consistent across tables: registration campaign = first-touch campaign = check-in campaign.
- Fields that do **not** exist: college, demographics, city, revenue or price, rep IDs, referral links, deposits, per-campaign budgets, unique reach.

**Per-campaign results (final, 20 Apr):**

| Campaign | Owner | Spend | Registered | Attended | Show rate | ₹ per attendee | Opt-out |
|---|---|---|---|---|---|---|---|
| Campus Ambassadors (C01) | Meera Iyer, T03 | ₹42,000 | 520 | 390 | 75.0% | ₹107.69 | 3.0% |
| Paid Social (C02) | Arjun Verma, T04 | ₹93,000 | 680 | 340 | 50.0% | ₹273.53 | 12.2% |
| Creator Partners (C03) | Nisha Rao, T05 | ₹59,000 | 350 | 175 | 50.0% | ₹337.14 | 8.8% |
| College Partnerships (C04) | Meera Iyer, T03 | ₹31,000 | 450 | 385 | 85.6% | ₹80.52 | 3.2% |
| Student Referrals (C05) | Dev Malhotra, T06 | ₹19,000 | 350 | 275 | 78.6% | ₹69.09 | 3.4% |
| Organic Search (C06) | Arjun Verma, T04 | ₹14,000 | 250 | 195 | 78.0% | ₹71.79 | 3.8% |
| Community Groups (C07) | Nisha Rao, T05 | ₹16,000 | 200 | 165 | 82.5% | ₹96.97 | 4.0% |

The full answer key for copilot testing is `docs/copilot-test-questions.md`.

---

## 4. Product architecture

**Stack:**
- Next.js **16.4** (App Router; read `AGENTS.md`, because APIs differ from older versions), React 19, Tailwind CSS 4
- `postgres` (postgres.js) against Supabase Postgres
- `@google/genai` 3.6 for Gemini function calling
- `react-markdown` + `remark-gfm`
- Self-hosted fonts: `@fontsource-variable/archivo` and `@fontsource/archivo-narrow`

**Principle: one source of numbers.**
```
data/raw/*.csv (1:1 from the xlsx) ──seed──► Postgres source tables (unchanged, deduplicated)
                                                    │  + app tables: settings, campaign_settings, tasks,
                                                    │    team, change_log, chat_messages, meta(data_version)
src/lib/dataset.ts  loads everything into memory, cached by meta.data_version
src/lib/metrics.ts  computeSnapshot / computeFunnel / computeTrend (as-of any date)
src/lib/rules.ts    evaluateRules (slide 3) + simulateBudgetShift (slide 1 model)
      │                                   │
/api/metrics (dashboard)          src/lib/copilot/tools.ts (14 tools) ──► agent.ts (Gemini loop)
```
Every write goes through `src/lib/mutations.ts`. It validates the input, writes in a transaction, logs to `change_log` and bumps `data_version`, so the next request recomputes everything, for both the dashboard and the copilot.

**Files**
- `db/schema.sql`: all tables. Source tables keep the dataset's column names.
- `src/lib/seedCore.ts`: loads the CSVs, deduplicates, logs `data_quality` and seeds the app tables. It's used by `npm run seed` and `POST /api/admin/seed`.
- `src/lib/dataset.ts`:
  - Runs the 14 named queries (`DATASET_QUERIES`) three at a time, with a 20 s timeout on the whole load, so a hung query can't block later requests.
  - Throws `NotSeededError` when the database is empty.
- `src/lib/metrics.ts`:
  - The snapshot covers phase, days to event, the target in force, totals, progress vs target and pacing.
  - Pacing: last-14-day run rate vs required daily rate. The projection uses `planning_show_rate` = 0.69 and is labelled an assumption.
  - Each campaign gets its KPIs and a projected cost per attendee before the event.
- `src/lib/rules.ts`:
  - **Guardrails per channel.** Before the event, cost per attendee is *projected*, and cancellation rate stands in for show rate.
  - **Pacing rule.**
  - **Per-bet rules:**
    - Bet 1 (per college): `no_data`, because there's no college field.
    - Bet 2: referral share of the last pre-event week.
    - Bet 3: confirmed share at T-7 as a proxy.
    - Bet 4: needs an `ambassador_count` setting, which doesn't exist yet, so `no_data`.
    - Bet 5: peak day vs capacity, or a forecast before the event.
  - **What-if:** registrations scale with (new spend / spend)^0.748. The show-rate basis is `auto`, `planning` or `last_edition_benchmark`.
- `src/lib/copilot/`:
  - `tools.ts`: tool declarations and the executor. The `NOT_IN_DATA` list feeds the copilot's "can't answer" behaviour. Write tools only create **drafts**.
  - `aggregate.ts`: flexible count/sum/group over raw tables (people, interactions, registrations, status_changes, checkins, campaign_daily). It respects the as-of date, counts external people only by default, and rejects unknown fields while listing the valid ones.
  - `calc.ts`: a safe arithmetic parser for the `calculate` tool (no eval).
  - `prompt.ts`: the system prompt. Rules: ground every number in tools, use calculate, check the dictionary before saying data is missing, label Evidence / Assumption / Unknown, cite thresholds, drafts need confirmation, end with a "Sources:" line, and request tools in parallel (at most 2 rounds).
  - `agent.ts`: the tool loop plus Gemini resilience; see §6.
- **API routes**:
  - `/api/metrics?asOf=`: everything the dashboard needs.
  - `/api/chat`: POST streams NDJSON events (`thinking`, `model_done`, `notice`, `tool`, then `done` or `error`). GET returns the history and DELETE clears it, keyed by `sessionId`.
  - `/api/actions/confirm`: confirms or dismisses a draft. The draft is re-read from the stored assistant message, never trusted from the client, and double-confirm is rejected.
  - `/api/tasks` (GET, POST), `/api/tasks/[id]` (PATCH, DELETE), `/api/campaigns/[id]` (PATCH status/budget), `/api/settings` (PATCH).
  - `/api/admin/seed`: POST with header `x-admin-token`. It **wipes and reloads** the original data, including tasks and chats.
  - `/api/health`: always returns 200 and never shows secrets. `?deep=1` times each dataset query; `?models=1` lists the Gemini models the key can use; `?gemini=1` times the top models with a tiny prompt and with the full copilot setup.
- **UI** (`src/app/page.tsx`, `src/components/*`): a single page.
  - The **StatusBoard**: a dark top strip styled like a Mumbai local-train indicator board, with amber figures, an as-of date picker and presets.
  - The **FlagsPanel**: rules needing a decision, each with an "Ask copilot" button.
  - The **FunnelPanel**, the **WeeklyPanel** (an SVG bar chart) and the **CampaignTable** (inline status select and budget input).
  - The **TaskBoard**: four columns, add/move/delete, due dates, and a "Copilot" badge with evidence.
  - The **Copilot** panel on the right: suggested prompts, markdown answers, a "Show work" trace, draft cards with Confirm/Dismiss, and live progress with per-step timings. `?chat=<id>` opens a specific saved conversation.
  - Design tokens are in `globals.css`: ink on white; verdict colours go/wait/halt/none; board `#16181D` with amber `#F2B33D`. The design deliberately avoids the deck's cream and terracotta look.

**Assumptions in the product** (all labelled in the UI and the copilot):
- Per-campaign budgets are seeded as a pro-rata split of the ₹3L revised budget by 2025 spend share, because the dataset has only the total. They're editable.
- Settings: `planning_show_rate` 0.69, `watch_max_cancel_rate` 0.10. The deck thresholds (₹200, 55%, 5%, 10% pacing, 3,500 capacity, base 2,711, stretch 4,236) are seeded as settings with their source.

---

## 5. Deployment

| Piece | Where |
|---|---|
| GitHub | https://github.com/vaibhav21148/RISA_Attendee_Growth_Centre (branch `main`). The Claude GitHub App has access. |
| Vercel | https://risa-attendee-growth-centre.vercel.app (Hobby plan). Functions pinned to **icn1, Seoul**, by `vercel.json`. It auto-deploys on push to `main`. |
| Supabase | Project `rxrloxmylvmjanqkeycu`, region **ap-northeast-2, Seoul**. The app uses the **Transaction pooler** (port 6543). The direct connection is IPv6-only on the free tier. |
| Gemini | A Google AI Studio free-tier key. The models available to it include gemini-3.8/3.7/3.6/3.5-flash, gemini-2.5-flash, gemini-flash-latest and the lite variants. |

**Vercel environment variables:**
- `DATABASE_URL`: the pooler URI. **The password contains `@`, so write it as `%40` in the URL.**
- `GEMINI_API_KEY`
- `ADMIN_TOKEN`
- Optional: `GEMINI_MODEL` (default `gemini-flash-latest`; `gemini-3.7-flash` is suggested), `COPILOT_THINKING=low` (default minimal), `COPILOT_BUDGET_MS` (default 50000), `COPILOT_HEDGE_MS` (default 8000), `GEMINI_API_VERSION` (default `v1beta`), and `GEMINI_BASE_URL` (tests only).

**Secrets are never committed.** The DB password and admin token were shared in chat, so they **should be rotated**: reset the Supabase DB password, then update `DATABASE_URL` and `ADMIN_TOKEN` in Vercel.

**Reseeding production** (the user is on Windows PowerShell):
```powershell
try { Invoke-RestMethod -Method Post -Uri https://risa-attendee-growth-centre.vercel.app/api/admin/seed -Headers @{ "x-admin-token" = "<ADMIN_TOKEN>" } } catch { $_.ErrorDetails.Message }
```
Free Supabase projects pause after 7 days without activity, so un-pause before RISA reviews it.

---

## 6. Problems hit and how they were fixed (chronological)

1. **Vercel had no `DATABASE_URL`**, so the app fell back to localhost. The variable was added and the app redeployed. `/api/health` was built to make problems like this visible.
2. **"Loading metrics…" forever.** One hung pooler query blocked every later request on the instance, because a shared promise never settled. The fix: a 20 s timeout on the dataset load, queries three at a time, `fetch_types: false` and `connect_timeout: 10`, plus a 30 s timeout in the client that shows the error.
3. **Gemini "model not found" on API v1.** The fix: use `v1beta`, and fall back automatically to the best usable model (`listUsableModels` ranks stable Flash models newest first).
4. **503 "high demand", then a Vercel `FUNCTION_INVOCATION_TIMEOUT`.** The SDK's built-in retries (5 attempts with backoff up to 60 s) kept requests spinning. The fix: `retryOptions: { attempts: 1 }`, our own fallback, a 50 s budget per answer, and `maxDuration = 60` on chat (the Hobby limit).
5. **504 DEADLINE_EXCEEDED.** The SDK sends `httpOptions.timeout` to Google as the server deadline, and that error wasn't classed as busy. The fix: treat 429/500/502/503/504, DEADLINE_EXCEEDED, UNAVAILABLE and timeouts as busy.
6. **"Cannot set property message…".** My code mutated SDK error objects, whose `message` is read-only. The fix: wrap them in `ModelError`.
7. **Every model slow (more than 15 s per call).** The final design uses **hedged requests**:
   - Start the current model. If it hasn't answered after 8 s, or fails as busy, start the next usable model in parallel (up to 3). The first answer wins.
   - Failed models are skipped for 5 minutes. The last working model is preferred for 5 minutes.
   - Real errors, such as a 400, fail fast.
   - Thinking is set to MINIMAL (thinkingBudget 0 on 2.5), with a retry without it if a model rejects the setting.
   - The prompt asks for parallel tool calls.

   The UI streams progress with timings per step.

**Current state of the copilot: not yet verified end to end against the real Gemini.** The development sandbox could not reach Google's API. All resilience paths were tested against `scripts/mock-gemini.py`, using the real SDK, in 8 scenarios, and all pass. The user's last live attempt was before the hedging fix (commit `bb4ac37`).

**First thing to do next:**
1. Ask the deployed copilot "Are we on track to hit our targets? If not, why?" at as-of 20 Apr and check it against `docs/copilot-test-questions.md`.
2. If it's still slow, open `/api/health?gemini=1` to measure the models' speed. If even the "tiny prompt" is slow, it's Gemini or the key. If only the "full copilot setup" is slow, shrink the tool declarations: the `aggregate_records` description is the largest.

---

## 7. Testing

| Command | What it checks |
|---|---|
| `npm run check` | 22 checks that the engine reproduces the independently computed numbers (totals, per campaign, as-of behaviour, target versions) and prints the funnel, trend, rules and what-if |
| `npm run test:copilot` | Tools, unknown fields rejected, date clamping, calculator, campaign and owner resolution, a scripted agent loop (diagnose → draft → confirm → saved task → data version bumped), and a spend edit flowing through to cost per attendee. Reseeds afterwards. |
| `npm run test:fallback` | Start `python3 scripts/mock-gemini.py` first. 8 resilience scenarios with the real SDK: ok, 503, 504, a hanging model, all models slow, thinking rejected, a bad request, all models hanging (clean stop under 50 s) |
| `npx tsc --noEmit && npm run lint && npm run build` | Must stay clean. ESLint forbids calling setState synchronously inside an effect, so do it in callbacks or `.then`. |

**Local database:** any Postgres works. Set `DATABASE_URL` in `.env.local`, then `npm run seed`.

---

## 8. What is left (prioritised by grade weight)

1. **Verify the live copilot** with the test questions, and tune speed if needed (§6).
2. **Finish the dashboard pages and features:**
   - A dedicated Bets & Rules view.
   - Trends per campaign and metric.
   - A settings editor (thresholds and assumptions, using the existing `/api/settings`).
   - A data editor for daily marketing rows (so testers can change spend and reach).
   - A "Reset to original data" button (needs the admin token).
   - An `ambassador_count` setting, so Bet 4 can be measured.
   - Budget pacing per campaign.
3. **Demonstrate the full workflow**: diagnose → recommend → draft → confirm → board updates → follow-up → "can't answer". Optionally record it.
4. **Write the full README** (extra credit):
   - Research and sources, assumptions vs facts, the deck's funnel math step by step.
   - The prioritisation framework, the metric definitions, the copilot design and testing.
   - Limitations, tools used, and what was reused.
5. **Update deck slide 2**: the email nurture claim (68.9% vs 69.2%).
6. **Optional:** a simulated 2026 layer for the five bets (with the college, rep and referral fields the 2025 data lacks), clearly labelled as simulated.
7. **Rotate secrets** (§5).

---

## 9. People and environment

- **Author on the deck:** Priyanshu Gehlot. **GitHub account:** vaibhav21148.
- The user works on Windows with PowerShell, timezone IST.
- Tone the user prefers: direct, step-by-step guidance; they're not a deep infra person, so give exact clicks and commands.
