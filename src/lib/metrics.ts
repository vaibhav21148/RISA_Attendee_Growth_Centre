/**
 * Metrics engine. Pure functions over a Dataset and an "as of" IST date.
 *
 * Definitions (all from the dataset Read-me / field guide):
 *  - A date means the END of that IST day; nothing after it is visible.
 *  - Only person_type = 'external' counts toward people / registrations / attendees.
 *  - Identified people: external people with first_seen_at <= cutoff (attributed to first campaign).
 *  - Registered people: distinct external people with a registration created <= cutoff
 *    (attributed to the registration's recorded acquisition campaign).
 *  - Registration status: latest status version per registration with effective_at <= cutoff.
 *  - Verified attendee: distinct external person with an admitted + verified check-in <= cutoff.
 *    Attendees with no registration are walk-ins (no campaign).
 *  - Show rate: registered people who attended / registered people. Only meaningful once the event starts.
 *  - Spend: net posted spend (debits less credits) for activity dates <= as-of date.
 *  - Reach / impressions / clicks / sessions / form starts are anonymous platform counts, not people.
 */
import {
  type Dataset,
  type Target,
  addDays,
  daysBetween,
  endOfIstDay,
  istDay,
} from "./dataset";

export const UNATTRIBUTED = "UNATTRIBUTED";

export interface CampaignMetrics {
  campaign_id: string;
  campaign_name: string;
  channel: string;
  owner_id: string | null;
  owner_name: string | null;
  status: string;
  budget_inr: number | null;
  spend_inr: number;
  budget_used_pct: number | null;
  impressions: number;
  clicks: number;
  reach: number;
  landing_sessions: number;
  form_starts: number;
  ctr: number | null;
  identified_people: number;
  registered_people: number;
  registration_rate: number | null; // registered / identified
  status_counts: Record<string, number>;
  cancel_rate: number | null;
  attendees: number;
  show_rate: number | null;
  cost_per_identified: number | null;
  cost_per_registration: number | null;
  cost_per_attendee: number | null;
  projected_cost_per_attendee: number | null; // pre-event: spend / (registrations x planning show rate)
  opt_outs: number;
  opt_out_rate: number | null;
  share_of_registrations: number | null;
  share_of_attendees: number | null;
  share_of_spend: number | null;
  registrations_last_7d: number;
  registrations_prev_7d: number;
}

export interface Snapshot {
  as_of: string;
  data_covers: { from: string; to: string };
  as_of_beyond_data: boolean;
  phase: "before_campaigns" | "campaigning" | "event_days" | "post_event";
  days_to_event: number;
  event: { name: string; start_day: string; end_day: string };
  target: (Omit<Target, "effective_at"> & { effective_day: string }) | null;
  totals: {
    impressions: number;
    clicks: number;
    reach: number;
    landing_sessions: number;
    form_starts: number;
    spend_inr: number;
    identified_people: number;
    registered_people: number;
    status_counts: Record<string, number>;
    attendees: number;
    attendees_registered: number;
    attendees_walk_in: number;
    attendees_by_day: Record<string, number>;
    peak_day: { day: string; attendees: number; capacity: number; utilisation: number } | null;
    show_rate: number | null;
    cost_per_attendee: number | null;
    cost_per_registration: number | null;
    opt_outs: number;
    opt_out_rate: number | null;
    interactions_by_type: Record<string, number>;
  };
  vs_target: Record<
    string,
    { actual: number; goal: number | null; pct_of_goal: number | null; gap: number | null }
  >;
  pacing: {
    registrations_last_14d: number;
    daily_run_rate: number;
    required_daily_rate: number | null;
    pace_ratio: number | null;
    projected_registrations_at_event: number | null;
    projected_attendees_at_event: number | null;
    projected_spend_at_event: number | null;
    spend_last_14d: number;
    status: "ahead" | "on_track" | "behind" | "n/a";
    assumptions: string[];
  };
  campaigns: CampaignMetrics[];
  walk_ins: { attendees: number };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const div = (a: number, b: number) => (b > 0 ? a / b : null);

export function activeTarget(ds: Dataset, cutoff: number): Target | null {
  let t: Target | null = null;
  for (const x of ds.targets) if (x.effective_at <= cutoff) t = x;
  return t;
}

/** Latest status per registration as of cutoff. */
export function statusAsOf(ds: Dataset, cutoff: number): Map<string, string> {
  const m = new Map<string, string>();
  for (const h of ds.statusHistory) {
    if (h.at > cutoff) break; // sorted by time
    m.set(h.registration_id, h.status);
  }
  return m;
}

/** Core people-level facts visible at a cutoff (shared by several tools). */
export function peopleFacts(ds: Dataset, cutoff: number) {
  const ext = ds.externalIds;
  const identified = ds.people.filter((p) => ext.has(p.person_id) && p.first_seen <= cutoff);
  const regs = ds.registrations.filter((r) => ext.has(r.person_id) && r.at <= cutoff);
  const regByPerson = new Map<string, (typeof regs)[number]>();
  for (const r of regs) if (!regByPerson.has(r.person_id)) regByPerson.set(r.person_id, r);

  const admitted = ds.checkins.filter(
    (c) => ext.has(c.person_id) && c.at <= cutoff && c.result === "admitted" && c.verification === "verified",
  );
  const attendeeCampaign = new Map<string, string>(); // person -> campaign or UNATTRIBUTED
  const byDay: Record<string, Set<string>> = {};
  for (const c of admitted) {
    const reg = regByPerson.get(c.person_id);
    attendeeCampaign.set(c.person_id, reg?.campaign_id ?? c.campaign_id ?? UNATTRIBUTED);
    (byDay[istDay(c.at)] ??= new Set()).add(c.person_id);
  }
  const optedOut = new Map<string, string | null>();
  for (const i of ds.interactions)
    if (i.event_type === "opted_out" && i.at <= cutoff && ext.has(i.person_id) && !optedOut.has(i.person_id))
      optedOut.set(i.person_id, i.campaign_id);

  return { identified, regs, regByPerson, admitted, attendeeCampaign, byDay, optedOut };
}

export function computeSnapshot(ds: Dataset, asOf: string): Snapshot {
  const cutoff = endOfIstDay(asOf);
  const s = ds.settings;
  const planningShow = s.planning_show_rate?.value ?? 0.69;
  const capacity = s.venue_capacity_per_day?.value ?? 3500;
  const target = activeTarget(ds, cutoff);
  const eventStart = ds.event.event_start_day;
  const daysToEvent = daysBetween(asOf, eventStart);
  const firstActivity = ds.daily.reduce((m, d) => (d.day < m ? d.day : m), "9999-12-31");

  const phase: Snapshot["phase"] =
    cutoff >= ds.event.event_ends_at ? "post_event" : cutoff >= ds.event.event_starts_at ? "event_days" : asOf < firstActivity ? "before_campaigns" : "campaigning";
  const eventStarted = cutoff >= ds.event.event_starts_at;

  const daily = ds.daily.filter((d) => d.day <= asOf);
  const f = peopleFacts(ds, cutoff);
  const status = statusAsOf(ds, cutoff);

  // ---- per campaign ----
  const sumBy = <K extends keyof (typeof daily)[number]>(cid: string | null, k: K) =>
    daily.filter((d) => cid === null || d.campaign_id === cid).reduce((a, d) => a + (d[k] as number), 0);

  const last7From = addDays(asOf, -6);
  const prev7From = addDays(asOf, -13);
  const prev7To = addDays(asOf, -7);
  const inDays = (ms: number, from: string, to: string) => {
    const d = istDay(ms);
    return d >= from && d <= to;
  };

  const totalSpend = sumBy(null, "spend");
  const totalRegs = f.regs.length;
  const totalAtt = f.attendeeCampaign.size;

  const campaigns: CampaignMetrics[] = ds.campaigns.map((c) => {
    const id = c.campaign_id;
    const spend = sumBy(id, "spend");
    const identified = f.identified.filter((p) => p.first_campaign_id === id).length;
    const regs = f.regs.filter((r) => r.campaign_id === id);
    const statusCounts: Record<string, number> = {};
    for (const r of regs) {
      const st = status.get(r.registration_id) ?? "no_status_yet";
      statusCounts[st] = (statusCounts[st] ?? 0) + 1;
    }
    const regPeople = new Set(regs.map((r) => r.person_id));
    let attendees = 0;
    let regAttendees = 0;
    for (const [pid, cid] of f.attendeeCampaign) {
      if (cid === id) {
        attendees++;
        if (regPeople.has(pid)) regAttendees++;
      }
    }
    let optOuts = 0;
    for (const cid of f.optedOut.values()) if (cid === id) optOuts++;
    const impressions = sumBy(id, "impressions");
    const clicks = sumBy(id, "clicks");
    return {
      campaign_id: id,
      campaign_name: c.campaign_name,
      channel: c.channel,
      owner_id: c.owner_id,
      owner_name: c.owner_name,
      status: c.status,
      budget_inr: c.budget_inr,
      spend_inr: spend,
      budget_used_pct: c.budget_inr ? r4(spend / c.budget_inr) : null,
      impressions,
      clicks,
      reach: sumBy(id, "reach"),
      landing_sessions: sumBy(id, "sessions"),
      form_starts: sumBy(id, "reg_starts"),
      ctr: div(clicks, impressions) === null ? null : r4(clicks / impressions),
      identified_people: identified,
      registered_people: regPeople.size,
      registration_rate: identified ? r4(regPeople.size / identified) : null,
      status_counts: statusCounts,
      cancel_rate: regs.length ? r4((statusCounts.cancelled ?? 0) / regs.length) : null,
      attendees,
      show_rate: eventStarted && regPeople.size ? r4(regAttendees / regPeople.size) : null,
      cost_per_identified: identified ? r2(spend / identified) : null,
      cost_per_registration: regPeople.size ? r2(spend / regPeople.size) : null,
      cost_per_attendee: eventStarted && attendees ? r2(spend / attendees) : null,
      projected_cost_per_attendee:
        !eventStarted && regPeople.size ? r2(spend / (regPeople.size * planningShow)) : null,
      opt_outs: optOuts,
      opt_out_rate: identified ? r4(optOuts / identified) : null,
      share_of_registrations: totalRegs ? r4(regPeople.size / totalRegs) : null,
      share_of_attendees: totalAtt ? r4(attendees / totalAtt) : null,
      share_of_spend: totalSpend ? r4(spend / totalSpend) : null,
      registrations_last_7d: regs.filter((r) => inDays(r.at, last7From, asOf)).length,
      registrations_prev_7d: regs.filter((r) => inDays(r.at, prev7From, prev7To)).length,
    };
  });

  // ---- totals ----
  const statusCounts: Record<string, number> = {};
  for (const r of f.regs) {
    const st = status.get(r.registration_id) ?? "no_status_yet";
    statusCounts[st] = (statusCounts[st] ?? 0) + 1;
  }
  const regPeopleAll = new Set(f.regs.map((r) => r.person_id));
  let attRegistered = 0;
  for (const pid of f.attendeeCampaign.keys()) if (regPeopleAll.has(pid)) attRegistered++;
  const walkIns = totalAtt - attRegistered;
  const byDay = Object.fromEntries(Object.entries(f.byDay).map(([d, set]) => [d, set.size]));
  const peak = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
  const interactionsByType: Record<string, number> = {};
  for (const i of ds.interactions)
    if (i.at <= cutoff && ds.externalIds.has(i.person_id))
      interactionsByType[i.event_type] = (interactionsByType[i.event_type] ?? 0) + 1;

  const totals: Snapshot["totals"] = {
    impressions: sumBy(null, "impressions"),
    clicks: sumBy(null, "clicks"),
    reach: sumBy(null, "reach"),
    landing_sessions: sumBy(null, "sessions"),
    form_starts: sumBy(null, "reg_starts"),
    spend_inr: totalSpend,
    identified_people: f.identified.length,
    registered_people: regPeopleAll.size,
    status_counts: statusCounts,
    attendees: totalAtt,
    attendees_registered: attRegistered,
    attendees_walk_in: walkIns,
    attendees_by_day: byDay,
    peak_day: peak
      ? { day: peak[0], attendees: peak[1], capacity, utilisation: r4(peak[1] / capacity) }
      : null,
    show_rate: eventStarted && regPeopleAll.size ? r4(attRegistered / regPeopleAll.size) : null,
    cost_per_attendee: eventStarted && totalAtt ? r2(totalSpend / totalAtt) : null,
    cost_per_registration: regPeopleAll.size ? r2(totalSpend / regPeopleAll.size) : null,
    opt_outs: f.optedOut.size,
    opt_out_rate: f.identified.length ? r4(f.optedOut.size / f.identified.length) : null,
    interactions_by_type: interactionsByType,
  };

  const vt = (actual: number, goal: number | null) => ({
    actual,
    goal,
    pct_of_goal: goal ? r4(actual / goal) : null,
    gap: goal === null ? null : actual - goal,
  });
  const vs_target: Snapshot["vs_target"] = {
    identified_people: vt(totals.identified_people, target?.identified_external_people_goal ?? null),
    registered_people: vt(totals.registered_people, target?.registration_goal ?? null),
    verified_attendees: vt(totals.attendees, target?.unique_external_visitors_goal ?? null),
    spend_vs_budget: vt(totals.spend_inr, target?.marketing_budget_inr ?? null),
  };

  // ---- pacing (only meaningful before the event) ----
  const from14 = addDays(asOf, -13);
  const regs14 = f.regs.filter((r) => inDays(r.at, from14, asOf)).length;
  const spend14 = daily.filter((d) => d.day >= from14).reduce((a, d) => a + d.spend, 0);
  const runRate = regs14 / 14;
  const assumptions: string[] = [];
  let pacing: Snapshot["pacing"];
  if (daysToEvent > 0 && target) {
    const need = target.registration_goal - totals.registered_people;
    const required = need > 0 ? need / daysToEvent : 0;
    const projRegs = totals.registered_people + runRate * daysToEvent;
    const ratio = required > 0 ? runRate / required : null;
    const thr = s.pacing_behind_threshold?.value ?? 0.1;
    assumptions.push(
      "Projection = registrations so far + last-14-day daily run rate x days left (straight line, no last-week surge).",
      `Projected attendees = projected registrations x planning show rate ${planningShow} (setting; last edition's actual was 0.6875).`,
      "Projected spend = spend so far + last-14-day daily spend x days left.",
    );
    pacing = {
      registrations_last_14d: regs14,
      daily_run_rate: r2(runRate),
      required_daily_rate: r2(required),
      pace_ratio: ratio === null ? null : r2(ratio),
      projected_registrations_at_event: Math.round(projRegs),
      projected_attendees_at_event: Math.round(projRegs * planningShow),
      projected_spend_at_event: Math.round(totals.spend_inr + (spend14 / 14) * daysToEvent),
      spend_last_14d: spend14,
      status: ratio === null ? "ahead" : ratio >= 1 + thr ? "ahead" : ratio >= 1 - thr ? "on_track" : "behind",
      assumptions,
    };
  } else {
    pacing = {
      registrations_last_14d: regs14,
      daily_run_rate: r2(runRate),
      required_daily_rate: null,
      pace_ratio: null,
      projected_registrations_at_event: null,
      projected_attendees_at_event: null,
      projected_spend_at_event: null,
      spend_last_14d: spend14,
      status: "n/a",
      assumptions: [daysToEvent <= 0 ? "Event has started: actuals replace projections." : "No target in force yet."],
    };
  }

  return {
    as_of: asOf,
    data_covers: { from: ds.event.history_start, to: ds.event.history_end },
    as_of_beyond_data: asOf > ds.event.history_end,
    phase,
    days_to_event: daysToEvent,
    event: { name: ds.event.event_name, start_day: eventStart, end_day: ds.event.event_end_day },
    target: target
      ? {
          identified_external_people_goal: target.identified_external_people_goal,
          registration_goal: target.registration_goal,
          unique_external_visitors_goal: target.unique_external_visitors_goal,
          marketing_budget_inr: target.marketing_budget_inr,
          target_version: target.target_version,
          effective_day: istDay(target.effective_at),
        }
      : null,
    totals,
    vs_target,
    pacing,
    campaigns,
    walk_ins: { attendees: walkIns },
  };
}

// ---------------------------------------------------------------------------
// Funnel
// ---------------------------------------------------------------------------
export function computeFunnel(ds: Dataset, asOf: string, campaignId?: string | null) {
  const snap = computeSnapshot(ds, asOf);
  const c = campaignId ? snap.campaigns.find((x) => x.campaign_id === campaignId) : null;
  if (campaignId && !c) return { error: `Unknown campaign_id ${campaignId}` };
  const src = c ?? {
    impressions: snap.totals.impressions,
    clicks: snap.totals.clicks,
    reach: snap.totals.reach,
    landing_sessions: snap.totals.landing_sessions,
    form_starts: snap.totals.form_starts,
    identified_people: snap.totals.identified_people,
    registered_people: snap.totals.registered_people,
    attendees: snap.totals.attendees_registered,
  };
  const attendeesFromRegistrants = c
    ? c.attendees // campaign attendees are all registrants (walk-ins have no campaign)
    : snap.totals.attendees_registered;
  const stages = [
    { stage: "impressions", count: src.impressions, kind: "anonymous platform events" },
    { stage: "clicks", count: src.clicks, kind: "anonymous platform events" },
    { stage: "landing_sessions", count: src.landing_sessions, kind: "anonymous sessions" },
    { stage: "form_starts", count: src.form_starts, kind: "anonymous form-start events" },
    { stage: "identified_people", count: src.identified_people, kind: "distinct external people" },
    { stage: "registered_people", count: src.registered_people, kind: "distinct external people" },
    { stage: "attended_registrants", count: attendeesFromRegistrants, kind: "distinct verified attendees who registered" },
  ];
  const withRates = stages.map((s, i) => ({
    ...s,
    conversion_from_previous: i === 0 ? null : stages[i - 1].count ? r4(s.count / stages[i - 1].count) : null,
  }));
  // biggest drop among the identified-people stages (comparable units)
  const personStages = withRates.slice(5);
  const worst = personStages.reduce<(typeof withRates)[number] | null>(
    (w, s) => (s.conversion_from_previous !== null && (w === null || s.conversion_from_previous < (w.conversion_from_previous ?? 1)) ? s : w),
    null,
  );
  return {
    as_of: asOf,
    scope: c ? c.campaign_name : "All campaigns",
    reported_reach: src.reach,
    stages: withRates,
    walk_in_attendees_not_in_funnel: c ? 0 : snap.totals.attendees_walk_in,
    total_verified_attendees: c ? c.attendees : snap.totals.attendees,
    weakest_person_level_step: worst
      ? { into_stage: worst.stage, conversion: worst.conversion_from_previous }
      : null,
    notes: [
      "Impressions/clicks/sessions/form starts are anonymous event counts; conversions between them and identified people are indicative only.",
      snap.phase === "campaigning" || snap.phase === "before_campaigns"
        ? "Event has not happened at this date, so attendance is 0 by definition."
        : "Attendance = admitted + verified check-ins, distinct external people.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Trends (weekly or daily buckets ending on as_of)
// ---------------------------------------------------------------------------
export type TrendMetric =
  | "registrations"
  | "identified_people"
  | "spend_inr"
  | "reach"
  | "clicks"
  | "form_starts"
  | "opt_outs"
  | "cancellations"
  | "attendees";

export function computeTrend(
  ds: Dataset,
  asOf: string,
  metric: TrendMetric,
  opts: { campaignId?: string | null; granularity?: "day" | "week"; periods?: number } = {},
) {
  const gran = opts.granularity ?? "week";
  const periods = Math.min(Math.max(opts.periods ?? 6, 1), gran === "week" ? 16 : 60);
  const len = gran === "week" ? 7 : 1;
  const cid = opts.campaignId ?? null;
  const ext = ds.externalIds;
  const buckets: { from: string; to: string; value: number }[] = [];
  for (let i = periods - 1; i >= 0; i--) {
    const to = addDays(asOf, -i * len);
    const from = addDays(to, -(len - 1));
    buckets.push({ from, to, value: 0 });
  }
  const start = buckets[0].from;
  const place = (day: string, v: number) => {
    if (day < start || day > asOf) return;
    const b = buckets.find((x) => day >= x.from && day <= x.to);
    if (b) b.value += v;
  };
  const cut = endOfIstDay(asOf);
  switch (metric) {
    case "registrations":
      for (const r of ds.registrations)
        if (ext.has(r.person_id) && r.at <= cut && (!cid || r.campaign_id === cid)) place(istDay(r.at), 1);
      break;
    case "identified_people":
      for (const p of ds.people)
        if (ext.has(p.person_id) && p.first_seen <= cut && (!cid || p.first_campaign_id === cid)) place(istDay(p.first_seen), 1);
      break;
    case "spend_inr":
    case "reach":
    case "clicks":
    case "form_starts": {
      const k = metric === "spend_inr" ? "spend" : metric === "form_starts" ? "reg_starts" : metric;
      for (const d of ds.daily) if (!cid || d.campaign_id === cid) place(d.day, d[k as "spend"]);
      break;
    }
    case "opt_outs":
      for (const i of ds.interactions)
        if (i.event_type === "opted_out" && ext.has(i.person_id) && i.at <= cut && (!cid || i.campaign_id === cid))
          place(istDay(i.at), 1);
      break;
    case "cancellations": {
      const regCampaign = new Map(ds.registrations.map((r) => [r.registration_id, r]));
      for (const h of ds.statusHistory) {
        const r = regCampaign.get(h.registration_id);
        if (h.status === "cancelled" && h.at <= cut && r && ext.has(r.person_id) && (!cid || r.campaign_id === cid))
          place(istDay(h.at), 1);
      }
      break;
    }
    case "attendees": {
      const f = peopleFacts(ds, cut);
      const firstDay = new Map<string, string>();
      for (const c of f.admitted) {
        const d = istDay(c.at);
        if (!firstDay.has(c.person_id) || d < firstDay.get(c.person_id)!) firstDay.set(c.person_id, d);
      }
      for (const [pid, d] of firstDay) if (!cid || f.attendeeCampaign.get(pid) === cid) place(d, 1);
      break;
    }
  }
  const last = buckets[buckets.length - 1]?.value ?? 0;
  const prev = buckets[buckets.length - 2]?.value ?? null;
  return {
    metric,
    scope: cid ? ds.campaigns.find((c) => c.campaign_id === cid)?.campaign_name ?? cid : "All campaigns",
    granularity: gran,
    buckets,
    latest: last,
    previous: prev,
    change_vs_previous: prev === null ? null : last - prev,
    pct_change_vs_previous: prev ? r4((last - prev) / prev) : null,
    total_over_window: buckets.reduce((a, b) => a + b.value, 0),
  };
}

export const fmtPct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
