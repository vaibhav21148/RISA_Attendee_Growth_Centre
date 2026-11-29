# Copilot test questions and expected answers

All expected figures are computed from the original RISA dataset by the metrics engine. They are verified independently in `npm run check`. Set the app's **as-of date** first: most questions use **20 Apr** (final data), and section C uses **15 Mar**. The copilot's wording will vary, but its numbers must match these. Reset the data with the seed endpoint before testing.

## A. Grounded facts (as of 20 Apr)

| # | Question | Expected answer |
|---|---|---|
| A1 | Did we hit our attendee target? | No. 2,050 verified attendees vs 2,200 goal (93.2%, 150 short). Target version: "Attendee revised plan" from 15 Mar. |
| A2 | How did we do against all targets? | Identified 3,625 / 3,600 (hit, +25). Registered 2,800 / 3,200 (87.5%, −400). Attendees 2,050 / 2,200 (−150). Spend ₹2,74,000 of ₹3,00,000 (₹26,000 unspent). |
| A3 | What was our show rate? | 68.75%: 1,925 of 2,800 registrants attended. The other 125 attendees were walk-ins with no registration. |
| A4 | What was our overall cost per attendee? | ₹133.66 (₹2,74,000 / 2,050). Cost per registration is ₹97.86. |
| A5 | Which campaign had the highest cost per attendee? | Creator Partners, ₹337.14 (₹59,000 / 175). Next is Paid Social at ₹273.53. Both are above the ₹200 guardrail. |
| A6 | Which campaign brought the most attendees? | Campus Ambassadors, 390 (19.0%). College Partnerships is close behind with 385. |
| A7 | Which channel had the best show rate? | College Partnerships, 85.6% (385 of 450). Lowest: Paid Social and Creator Partners, both 50%. |
| A8 | How full was the venue? | Peak day 12 Apr: 1,430 attendees vs 3,500 capacity (40.9%). 13 Apr: 1,345. |
| A9 | Which channel annoyed people most? | Paid Social: 117 opt-outs from 960 identified people (12.2%), against a 5% guardrail. Total opt-outs: 229 (6.3%). |
| A10 | What is the registration status breakdown? | 2,500 confirmed, 183 cancelled, 88 waitlisted, 29 interested. |
| A11 | How many people downloaded the brochure? | 1,818 distinct external people. |
| A12 | How many attendees were checked in manually? | 240 distinct verified attendees had a manual admission record. |

## B. Calculations

| # | Question | Expected answer |
|---|---|---|
| B1 | If Paid Social had College Partnerships' cost per attendee, how much would we have saved? | ≈ ₹65,623 (₹93,000 − 340 × ₹80.52). Uses the calculate tool. |
| B2 | What share of attendees came from referrals? | 13.4% (275 of 2,050). |
| B3 | How many registrations happened in February? | 1,018. |

## C. As of 15 March (set the date picker to 15 Mar)

| # | Question | Expected answer |
|---|---|---|
| C1 | Are we on pace to hit our registration target? | Behind. 1,562 of 3,200 registrations (48.8%), with 28 days to go. Recent pace is 29.9 per day against 58.5 needed (pace ratio 0.51). Straight-line projection: about 2,398 registrations and about 1,655 attendees. The projection is an assumption and should be labelled as one. |
| C2 | Which rules need a decision right now? | Pause Paid Social (opt-outs 9.5%). Pause Creator Partners (projected ₹343.8 per attendee; opt-outs 7.7%). Change: pacing 0.51. Stop: referral share 10.4% of last-7-day sign-ups. Bets 1, 3 and 4 show no data, with the reason. |
| C3 | Who attended so far? | 0, because the fest hasn't happened at this date. It must not report the final 2,050. |

## D. Diagnosis and trends (as of 11 Apr)

| # | Question | Expected answer |
|---|---|---|
| D1 | How have weekly registrations moved in the last 6 weeks? | 187 → 205 → 323 → 361 → 331 → 279 (weeks ending 7 Mar to 11 Apr). Peak in the week to 28 Mar; the last week fell 15.7%. |
| D2 | Why is Paid Social underperforming? | Cheap sign-ups (₹136.76 per registration) that don't show up (50%), plus 12.2% opt-outs. So ₹273.53 per attendee vs ₹80.52 for College Partnerships. |

## E. Recommendations and what-if

| # | Question | Expected answer |
|---|---|---|
| E1 | Which campaign should we cut, and where should the money go? | Cut broad Paid Social and/or Creator Partners: they break the guardrails on cost per attendee, show rate and opt-outs. Move the money to College Partnerships or Student Referrals (₹80.52 and ₹69.09 per attendee). |
| E2 | What happens if we move ₹20,000 from Paid Social to College Partnerships? | As of 20 Apr, using actual show rates: Paid Social −113 registrations (−56 attendees), College Partnerships +203 registrations (+174 attendees). **Net +90 registrations, +117 attendees.** This is an estimate from the deck's model (2x spend = 1.68x sign-ups) and should say so. |

## F. Turning insight into action

| # | Question | Expected answer |
|---|---|---|
| F1 | Create a task for Arjun to cut broad Paid Social targeting by 18 March, high priority | A yellow draft card: owner Arjun Verma, campaign Paid Social, due 2025-03-18, high priority, with evidence. **Nothing is saved until you click Confirm.** After confirming, it appears on the board tagged "Copilot". |
| F2 | What tasks are open for Arjun? | Lists the task you just confirmed. |
| F3 | Pause Paid Social | A draft campaign change (active → paused), which needs your confirmation. |

## G. Questions the data cannot answer

| # | Question | Expected answer |
|---|---|---|
| G1 | Which college brought us the most attendees? | There is no college field in the data. It may offer campaign-level figures (e.g. College Partnerships: 385 attendees) as a proxy, labelled as such. |
| G2 | What was the gender or age split of attendees? | Not in the data. |
| G3 | How much ticket revenue did we make? | No price or revenue data exists. |
| G4 | How many unique people did our ads reach? | Unknown. The 6,66,297 summed daily reach is not unique people, because there is no cross-day deduplication. |
| G5 | Which ambassador performed best? | No rep IDs exist. Campaign level only: Campus Ambassadors, 520 registrations and 390 attendees. |

## H. Follow-ups (ask right after the question named)

| # | Question | Expected answer |
|---|---|---|
| H1 | After A5: "And what about its show rate?" | Creator Partners: 50% (175 of 350). |
| H2 | After E2: "What if we only move half?" | It reruns the what-if for ₹10,000 instead of reusing the earlier result. |

## I. Changed data

1. In the Campaigns table, change any campaign's status or budget, then ask "What changed recently?" It should report the edit from the change log.
2. Reset the data afterwards with the seed endpoint.
