/**
 * Slide 3 rules as code. Each rule returns a verdict with the evidence used,
 * or `no_data` with the missing field, so the copilot never invents a signal.
 */
import { type Dataset, addDays, endOfIstDay, istDay } from "./dataset";
import { computeSnapshot, statusAsOf, type Snapshot } from "./metrics";

export type Verdict = "scale" | "keep" | "change" | "stop" | "pause" | "watch" | "no_data";

export interface RuleResult {
  rule_id: string;
  bet: string;
  applies_to: string;
  metric: string;
  value: number | string | null;
  thresholds: string;
  verdict: Verdict;
  evidence: string;
  measured: "actual" | "projected" | "proxy" | "not_measurable";
  missing_data?: string;
  suggested_action?: string;
}

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${(x * 100).toFixed(1)}%`);

export function evaluateRules(ds: Dataset, asOf: string, snap?: Snapshot): RuleResult[] {
  const s = snap ?? computeSnapshot(ds, asOf);
  const set = ds.settings;
  const maxCpa = set.guardrail_max_cost_per_attendee?.value ?? 200;
  const minShow = set.guardrail_min_show_rate?.value ?? 0.55;
  const maxOpt = set.guardrail_max_optout_rate?.value ?? 0.05;
  const capacity = set.venue_capacity_per_day?.value ?? 3500;
  const maxCancel = set.watch_max_cancel_rate?.value ?? 0.1;
  const out: RuleResult[] = [];
  const eventStarted = s.phase === "event_days" || s.phase === "post_event";

  // ---------- guardrails, every channel ----------
  for (const c of s.campaigns) {
    if (c.registered_people === 0 && c.spend_inr === 0) continue;
    const cpa = eventStarted ? c.cost_per_attendee : c.projected_cost_per_attendee;
    out.push({
      rule_id: `guardrail_cpa_${c.campaign_id}`,
      bet: "Guardrail",
      applies_to: c.campaign_name,
      metric: eventStarted ? "cost_per_attendee" : "projected_cost_per_attendee",
      value: cpa,
      thresholds: `pause if > ₹${maxCpa}`,
      verdict: cpa === null ? "no_data" : cpa > maxCpa ? "pause" : "keep",
      evidence: eventStarted
        ? `₹${c.spend_inr} spend / ${c.attendees} verified attendees`
        : `₹${c.spend_inr} spend / (${c.registered_people} registrations x planning show rate ${set.planning_show_rate?.value})`,
      measured: eventStarted ? "actual" : "projected",
      suggested_action: cpa !== null && cpa > maxCpa ? "Pause broad spend; keep retargeting / pay-per-sign-up only; move budget to P1 channels." : undefined,
    });
    if (eventStarted) {
      out.push({
        rule_id: `guardrail_show_${c.campaign_id}`,
        bet: "Guardrail",
        applies_to: c.campaign_name,
        metric: "show_rate",
        value: c.show_rate,
        thresholds: `pause if < ${pct(minShow)}`,
        verdict: c.show_rate === null ? "no_data" : c.show_rate < minShow ? "pause" : "keep",
        evidence: `${c.attendees} of ${c.registered_people} registrants attended`,
        measured: "actual",
      });
    } else {
      out.push({
        rule_id: `guardrail_show_${c.campaign_id}`,
        bet: "Guardrail",
        applies_to: c.campaign_name,
        metric: "cancel_rate (proxy for show rate before the event)",
        value: c.cancel_rate,
        thresholds: `watch if cancellations > ${pct(maxCancel)} of registrations`,
        verdict: c.cancel_rate === null ? "no_data" : c.cancel_rate > maxCancel ? "watch" : "keep",
        evidence: `${c.status_counts.cancelled ?? 0} cancelled of ${c.registered_people} registrations`,
        measured: "proxy",
      });
    }
    out.push({
      rule_id: `guardrail_optout_${c.campaign_id}`,
      bet: "Guardrail",
      applies_to: c.campaign_name,
      metric: "opt_out_rate",
      value: c.opt_out_rate,
      thresholds: `pause if > ${pct(maxOpt)}`,
      verdict: c.opt_out_rate === null ? "no_data" : c.opt_out_rate > maxOpt ? "pause" : "keep",
      evidence: `${c.opt_outs} opt-outs of ${c.identified_people} identified people`,
      measured: "actual",
      suggested_action: c.opt_out_rate !== null && c.opt_out_rate > maxOpt ? "Cut contact frequency / audience breadth for this channel." : undefined,
    });
  }

  // ---------- pacing ----------
  if (s.pacing.status !== "n/a") {
    out.push({
      rule_id: "pacing_registrations",
      bet: "Pacing vs plan",
      applies_to: "All campaigns",
      metric: "pace_ratio (14-day run rate / required daily rate)",
      value: s.pacing.pace_ratio,
      thresholds: `behind if < ${1 - (set.pacing_behind_threshold?.value ?? 0.1)}`,
      verdict: s.pacing.status === "behind" ? "change" : "keep",
      evidence: `${s.pacing.daily_run_rate}/day vs ${s.pacing.required_daily_rate}/day needed to reach ${s.target?.registration_goal} registrations in ${s.days_to_event} days`,
      measured: "projected",
      suggested_action: s.pacing.status === "behind" ? "Shift P4 (cold paid social) budget to P1 channels (college partnerships, referrals)." : undefined,
    });
  }

  // ---------- Bet 2: Squad Pass referrals (referral share of weekly sign-ups) ----------
  {
    // sign-ups stop once the fest starts, so after that judge the last pre-fest week
    const windowEnd = asOf < ds.event.event_start_day ? asOf : addDays(ds.event.event_start_day, -1);
    const cut = endOfIstDay(windowEnd);
    const from = addDays(windowEnd, -6);
    const week = ds.registrations.filter(
      (r) => ds.externalIds.has(r.person_id) && r.at <= cut && istDay(r.at) >= from,
    );
    const ref = week.filter((r) => ds.campaigns.find((c) => c.campaign_id === r.campaign_id)?.channel === "referrals");
    const share = week.length ? ref.length / week.length : null;
    const refCampaign = s.campaigns.find((c) => c.channel === "referrals");
    const show = refCampaign?.show_rate ?? null;
    out.push({
      rule_id: "bet2_referral_share",
      bet: "2. Squad Pass referrals",
      applies_to: refCampaign?.campaign_name ?? "referrals",
      metric: "referral share of last-7-day registrations",
      value: share === null ? null : Math.round(share * 10000) / 10000,
      thresholds: "scale ≥25% (and referred show ≥75%) · change 15–25% · stop <15% after 3 weeks",
      verdict:
        share === null ? "no_data" : share >= 0.25 && (show === null || show >= 0.75) ? "scale" : share >= 0.15 ? "change" : "stop",
      evidence: `${ref.length} of ${week.length} registrations in ${from}..${windowEnd}; referred show rate ${pct(show)}`,
      measured: "actual",
      missing_data: "Duplicate-referral rate (>5% stop rule) needs referral-link data, which is not in the dataset.",
    });
  }

  // ---------- Bet 1: College contingents ----------
  {
    const c = s.campaigns.find((x) => x.channel === "college_partners");
    out.push({
      rule_id: "bet1_signups_per_college",
      bet: "1. College contingents",
      applies_to: c?.campaign_name ?? "college_partners",
      metric: "sign-ups per partner college",
      value: null,
      thresholds: "scale ≥20/college · change 10–20 · stop <10 after 3 weeks",
      verdict: "no_data",
      evidence: c
        ? `Campaign-level only: ${c.registered_people} registrations, ${c.registrations_last_7d} in last 7 days, show rate ${pct(c.show_rate)}`
        : "no campaign",
      measured: "not_measurable",
      missing_data: "The dataset has no college field, so per-college sign-ups cannot be computed. Needs a college column on registrations (2026 tracking plan).",
    });
  }

  // ---------- Bet 3: Show-up guarantee (T-7 reconfirm proxy) ----------
  {
    const t7 = addDays(ds.event.event_start_day, -7);
    const reached = asOf >= t7;
    let value: number | null = null;
    let evidence = `T-7 is ${t7}; not reached at ${asOf}`;
    if (reached) {
      const st = statusAsOf(ds, endOfIstDay(t7));
      const regs = ds.registrations.filter((r) => ds.externalIds.has(r.person_id) && r.at <= endOfIstDay(t7));
      const conf = regs.filter((r) => st.get(r.registration_id) === "confirmed").length;
      value = regs.length ? Math.round((conf / regs.length) * 10000) / 10000 : null;
      evidence = `${conf} of ${regs.length} registrations were in 'confirmed' status at end of ${t7}`;
    }
    out.push({
      rule_id: "bet3_reconfirm_rate",
      bet: "3. Show-up guarantee",
      applies_to: "All registrations",
      metric: "confirmed share at T-7 (proxy for WhatsApp reconfirm rate)",
      value,
      thresholds: "scale (deposit for all) if reconfirm ≥85% and sign-up drop ≤10%",
      verdict: value === null ? "no_data" : value >= 0.85 ? "keep" : "watch",
      evidence,
      measured: value === null ? "not_measurable" : "proxy",
      missing_data: "Deposit A/B sign-up drop needs deposit/payment data, which is not in the dataset.",
    });
  }

  // ---------- Bet 4: Ambassador league ----------
  {
    const c = s.campaigns.find((x) => x.channel === "ambassadors");
    const reps = set.ambassador_count?.value ?? null;
    const perRep = c && reps ? c.registrations_last_7d / reps : null;
    out.push({
      rule_id: "bet4_signups_per_rep",
      bet: "4. Ambassador league",
      applies_to: c?.campaign_name ?? "ambassadors",
      metric: "sign-ups per rep per week",
      value: perRep === null ? null : Math.round(perRep * 100) / 100,
      thresholds: "scale top quartile ≥2/wk · change 0.5–1/wk · stop <0.5/wk after 3 weeks (plan needs ~1.2)",
      verdict: perRep === null ? "no_data" : perRep >= 1.2 ? "keep" : perRep >= 0.5 ? "change" : "stop",
      evidence: c ? `${c.registrations_last_7d} ambassador registrations in the last 7 days` : "no campaign",
      measured: perRep === null ? "not_measurable" : "proxy",
      missing_data: reps
        ? "Per-rep split needs rep IDs; this uses the average over the rep-count setting."
        : "Rep count and rep IDs are not in the dataset. Add setting 'ambassador_count' for an average.",
    });
  }

  // ---------- Bet 5: Walk-in booths / capacity ----------
  {
    const peak = s.totals.peak_day;
    let verdict: Verdict = "no_data";
    let value: number | null = null;
    let evidence = "No admissions yet at this date.";
    let measured: RuleResult["measured"] = "not_measurable";
    if (peak) {
      value = peak.utilisation;
      verdict = value >= 0.9 ? "stop" : value >= 0.8 ? "change" : "scale";
      evidence = `Peak day ${peak.day}: ${peak.attendees} verified attendees vs ${capacity}/day capacity`;
      measured = "actual";
    } else if (s.pacing.projected_attendees_at_event !== null) {
      const proj = s.pacing.projected_attendees_at_event * 0.7; // last edition: peak day held ~70% of unique attendees
      value = Math.round((proj / capacity) * 10000) / 10000;
      verdict = value >= 0.9 ? "stop" : value >= 0.8 ? "change" : "scale";
      evidence = `Forecast peak ≈ ${Math.round(proj)} (projected attendees x 0.70 peak-day share from last edition) vs ${capacity}`;
      measured = "projected";
    }
    out.push({
      rule_id: "bet5_capacity",
      bet: "5. Walk-in booths",
      applies_to: "Venue",
      metric: "peak-day attendance / capacity",
      value,
      thresholds: "open more passes <80% · timed entry 80–90% · close walk-ins ≥90%",
      verdict,
      evidence,
      measured,
      missing_data: "Booth-level sign-ups need a booth source field (2026 tracking plan).",
    });
  }

  return out;
}

// ---------------------------------------------------------------------------
// What-if: move budget between campaigns (slide 1 model)
// sign-ups scale with spend^e, e = log(1.68)/log(2) ≈ 0.748 (2x spend -> 1.68x sign-ups)
// ---------------------------------------------------------------------------
export const ELASTICITY = Math.log(1.68) / Math.log(2);

export function simulateBudgetShift(
  ds: Dataset,
  asOf: string,
  fromId: string,
  toId: string,
  amount: number,
  showRateBasis: "auto" | "planning" | "last_edition_benchmark" = "auto",
  elasticity = ELASTICITY,
) {
  const s = computeSnapshot(ds, asOf);
  const a = s.campaigns.find((c) => c.campaign_id === fromId);
  const b = s.campaigns.find((c) => c.campaign_id === toId);
  if (!a || !b) return { error: `Unknown campaign id(s): ${!a ? fromId : ""} ${!b ? toId : ""}`.trim() };
  if (amount <= 0) return { error: "amount_inr must be positive" };
  if (a.spend_inr <= 0 || b.spend_inr <= 0)
    return { error: "Both campaigns need positive spend so far to estimate a response curve." };
  if (amount >= a.spend_inr)
    return { error: `Cannot move ₹${amount}: ${a.campaign_name} has only ₹${a.spend_inr} of spend to scale from.` };
  const planning = ds.settings.planning_show_rate?.value ?? 0.69;
  const eventStarted = s.phase === "event_days" || s.phase === "post_event";
  // Which show rate converts extra registrations into attendees:
  //  - auto: actual channel show rate once the event has happened, else the planning setting
  //  - last_edition_benchmark: each channel's final show rate from the full dataset (a prior,
  //    useful for planning the next edition; in a pre-event replay it uses information from the future)
  const basis = showRateBasis === "auto" ? (eventStarted ? "actual" : "planning") : showRateBasis;
  const bench =
    basis === "last_edition_benchmark"
      ? new Map(computeSnapshot(ds, ds.event.history_end).campaigns.map((c) => [c.campaign_id, c.show_rate]))
      : null;
  const show = (c: typeof a) =>
    basis === "actual" && c.show_rate !== null
      ? c.show_rate
      : bench
        ? (bench.get(c.campaign_id) ?? planning)
        : planning;
  const regsAt = (c: typeof a, spend: number) => c.registered_people * Math.pow(spend / c.spend_inr, elasticity);
  const aNew = regsAt(a, a.spend_inr - amount);
  const bNew = regsAt(b, b.spend_inr + amount);
  const dA = aNew - a.registered_people;
  const dB = bNew - b.registered_people;
  const attA = dA * show(a);
  const attB = dB * show(b);
  const round = (x: number) => Math.round(x);
  return {
    as_of: asOf,
    move_inr: amount,
    from: { campaign: a.campaign_name, spend_before: a.spend_inr, spend_after: a.spend_inr - amount, registrations_change: round(dA), attendees_change: round(attA), show_rate_used: show(a) },
    to: { campaign: b.campaign_name, spend_before: b.spend_inr, spend_after: b.spend_inr + amount, registrations_change: round(dB), attendees_change: round(attB), show_rate_used: show(b) },
    net_registrations: round(dA + dB),
    net_attendees: round(attA + attB),
    show_rate_basis: basis,
    model: `Registrations scale with (new spend / spend so far)^${elasticity.toFixed(3)} per campaign (2x spend = 1.68x sign-ups, deck assumption). Attendees = registrations x ${basis === "actual" ? "each campaign's actual show rate" : basis === "last_edition_benchmark" ? "each campaign's last-edition show rate (benchmark)" : `planning show rate ${planning} for every campaign`}.`,
    caveats: [
      "Assumes each channel's past cost-efficiency holds and responds smoothly to budget; real channels can saturate or have fixed costs.",
      "Spend so far is the scaling base; this is an estimate, not an observed outcome.",
    ],
  };
}
