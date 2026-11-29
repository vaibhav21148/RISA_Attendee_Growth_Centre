/**
 * Flexible, read-only aggregation over the source tables so the copilot can
 * answer questions nobody anticipated ("how many brochure downloads did
 * creators drive in February?") without free-form SQL. Always respects the
 * as-of cutoff and, by default, external people only.
 */
import { type Dataset, addDays, endOfIstDay, istDay } from "../dataset";
import { statusAsOf } from "../metrics";

type Rec = Record<string, string | number | null>;

export const AGG_TABLES: Record<string, { time: string; fields: string[]; about: string }> = {
  people: {
    time: "first_seen_day",
    fields: ["person_id", "person_name", "person_type", "first_touch_source", "campaign_id", "campaign_name", "channel", "first_seen_day"],
    about: "One row per identity (identified person). campaign = first-touch campaign.",
  },
  interactions: {
    time: "day",
    fields: ["interaction_id", "person_id", "person_name", "event_type", "campaign_id", "campaign_name", "channel", "day"],
    about:
      "Identified engagement actions. event_type: page_visit, brochure_download, registration_start, event_question_submitted, nurture_email_sent, nurture_email_opened, nurture_email_clicked, opted_out.",
  },
  registrations: {
    time: "day",
    fields: ["registration_id", "person_id", "person_name", "campaign_id", "campaign_name", "channel", "day", "status_as_of"],
    about: "One row per registration (created date = day). status_as_of = latest status at the as-of date.",
  },
  status_changes: {
    time: "day",
    fields: ["history_id", "registration_id", "person_id", "status", "campaign_id", "campaign_name", "channel", "day"],
    about: "Every registration status version (interested, confirmed, cancelled, waitlisted) with its effective day.",
  },
  checkins: {
    time: "day",
    fields: ["event_id", "person_id", "person_name", "registration_id", "result", "verification", "source", "campaign_id", "campaign_name", "channel", "day", "hour"],
    about:
      "Admission observations. Only result=admitted AND verification=verified counts as attendance; one person can have several records. campaign empty = walk-in/staff/test.",
  },
  campaign_daily: {
    time: "day",
    fields: ["activity_id", "campaign_id", "campaign_name", "channel", "platform", "day", "impressions", "clicks", "reported_reach", "landing_page_sessions", "registration_starts", "marketing_spend_inr"],
    about: "Daily anonymous platform counts and net spend per campaign. Not people.",
  },
};

export interface AggArgs {
  table: string;
  measure?: string; // count | count_distinct:<field> | sum:<field> | avg:<field>
  filters?: { field: string; op: string; value: string | number | (string | number)[] }[];
  group_by?: string[];
  date_from?: string;
  date_to?: string;
  time_bucket?: "day" | "week" | "month";
  include_non_external?: boolean;
  limit?: number;
}

export function aggregateRecords(ds: Dataset, asOf: string, a: AggArgs) {
  const spec = AGG_TABLES[a.table];
  if (!spec) return { error: `Unknown table '${a.table}'. Tables: ${Object.keys(AGG_TABLES).join(", ")}` };
  const to = a.date_to && a.date_to < asOf ? a.date_to : asOf;
  const notes: string[] = [];
  if (a.date_to && a.date_to > asOf) notes.push(`date_to clamped to the as-of date ${asOf}; later records are not visible.`);
  const from = a.date_from ?? "0000-01-01";
  const cut = endOfIstDay(to);
  const camp = new Map(ds.campaigns.map((c) => [c.campaign_id, c]));
  const cname = (id: string | null) => (id ? camp.get(id)?.campaign_name ?? id : null);
  const chan = (id: string | null) => (id ? camp.get(id)?.channel ?? null : null);
  const ext = (pid: string) => a.include_non_external || ds.externalIds.has(pid);
  const pname = (pid: string) => ds.peopleById.get(pid)?.person_name ?? null;

  let rows: Rec[] = [];
  switch (a.table) {
    case "people":
      rows = ds.people
        .filter((p) => p.first_seen <= cut && ext(p.person_id))
        .map((p) => ({
          person_id: p.person_id, person_name: p.person_name, person_type: p.person_type,
          first_touch_source: p.first_touch_source, campaign_id: p.first_campaign_id,
          campaign_name: cname(p.first_campaign_id), channel: chan(p.first_campaign_id), first_seen_day: istDay(p.first_seen),
        }));
      break;
    case "interactions":
      rows = ds.interactions
        .filter((i) => i.at <= cut && ext(i.person_id))
        .map((i) => ({
          interaction_id: i.interaction_id, person_id: i.person_id, person_name: pname(i.person_id), event_type: i.event_type,
          campaign_id: i.campaign_id, campaign_name: cname(i.campaign_id), channel: chan(i.campaign_id), day: istDay(i.at),
        }));
      break;
    case "registrations": {
      const st = statusAsOf(ds, cut);
      rows = ds.registrations
        .filter((r) => r.at <= cut && ext(r.person_id))
        .map((r) => ({
          registration_id: r.registration_id, person_id: r.person_id, person_name: pname(r.person_id),
          campaign_id: r.campaign_id, campaign_name: cname(r.campaign_id), channel: chan(r.campaign_id),
          day: istDay(r.at), status_as_of: st.get(r.registration_id) ?? "no_status_yet",
        }));
      break;
    }
    case "status_changes": {
      const regs = new Map(ds.registrations.map((r) => [r.registration_id, r]));
      rows = ds.statusHistory
        .filter((h) => h.at <= cut)
        .map((h) => {
          const r = regs.get(h.registration_id);
          return {
            history_id: h.history_id, registration_id: h.registration_id, person_id: r?.person_id ?? null, status: h.status,
            campaign_id: r?.campaign_id ?? null, campaign_name: cname(r?.campaign_id ?? null), channel: chan(r?.campaign_id ?? null), day: istDay(h.at),
          };
        })
        .filter((x) => x.person_id && ext(x.person_id as string));
      break;
    }
    case "checkins":
      rows = ds.checkins
        .filter((c) => c.at <= cut && ext(c.person_id))
        .map((c) => ({
          event_id: c.event_id, person_id: c.person_id, person_name: pname(c.person_id), registration_id: c.registration_id,
          result: c.result, verification: c.verification, source: c.source, campaign_id: c.campaign_id,
          campaign_name: cname(c.campaign_id) ?? "Unattributed (walk-in/staff/test)", channel: chan(c.campaign_id),
          day: istDay(c.at), hour: Number(new Date(c.at + 5.5 * 3600e3).toISOString().slice(11, 13)),
        }));
      break;
    case "campaign_daily":
      rows = ds.daily
        .filter((d) => d.day <= to)
        .map((d) => ({
          activity_id: d.activity_id, campaign_id: d.campaign_id, campaign_name: cname(d.campaign_id), channel: chan(d.campaign_id),
          platform: d.platform, day: d.day, impressions: d.impressions, clicks: d.clicks, reported_reach: d.reach,
          landing_page_sessions: d.sessions, registration_starts: d.reg_starts, marketing_spend_inr: d.spend,
        }));
      if (a.include_non_external) notes.push("include_non_external has no effect on campaign_daily (anonymous counts).");
      break;
  }

  // date range on the table's time field
  rows = rows.filter((r) => {
    const d = r[spec.time] as string;
    return d >= from && d <= to;
  });

  // filters
  for (const f of a.filters ?? []) {
    if (!spec.fields.includes(f.field))
      return { error: `Field '${f.field}' does not exist on '${a.table}'. Available: ${spec.fields.join(", ")}` };
    const vals = Array.isArray(f.value)
      ? f.value.map(String)
      : (f.op === "in" || f.op === "not_in") ? String(f.value).split(",").map((x) => x.trim()) : [String(f.value ?? "")];
    const lc = vals.map((v) => v.toLowerCase());
    rows = rows.filter((r) => {
      const v = r[f.field];
      const s = v === null ? "" : String(v);
      switch (f.op) {
        case "eq": return s.toLowerCase() === lc[0];
        case "neq": return s.toLowerCase() !== lc[0];
        case "in": return lc.includes(s.toLowerCase());
        case "not_in": return !lc.includes(s.toLowerCase());
        case "contains": return s.toLowerCase().includes(lc[0]);
        case "gte": return typeof v === "number" ? v >= Number(vals[0]) : s >= vals[0];
        case "lte": return typeof v === "number" ? v <= Number(vals[0]) : s <= vals[0];
        case "is_empty": return v === null || s === "";
        case "not_empty": return !(v === null || s === "");
        default: return true;
      }
    });
  }

  // grouping (+ optional time bucket on the table's time field)
  const groupBy = [...(a.group_by ?? [])];
  for (const g of groupBy)
    if (!spec.fields.includes(g) && g !== "bucket")
      return { error: `Cannot group by '${g}' on '${a.table}'. Available: ${spec.fields.join(", ")}` };
  const bucketOf = (day: string) => {
    if (a.time_bucket === "month") return day.slice(0, 7);
    if (a.time_bucket === "week") {
      // weeks end on the as-of/to date, counting back in 7-day blocks
      const diff = Math.floor((Date.parse(to) - Date.parse(day)) / 86400000 / 7);
      const end = addDays(to, -diff * 7);
      return `${addDays(end, -6)}..${end}`;
    }
    return day;
  };
  if (a.time_bucket) groupBy.push("bucket");

  // measure
  const measure = a.measure ?? "count";
  const [mType, mField] = measure.split(":");
  if (!["count", "count_distinct", "sum", "avg", "min", "max"].includes(mType))
    return { error: `Unknown measure '${measure}'. Use count, count_distinct:<field>, sum:<field>, avg:<field>, min:<field>, max:<field>.` };
  if (mType !== "count" && (!mField || !spec.fields.includes(mField)))
    return { error: `Measure field '${mField}' not on '${a.table}'. Available: ${spec.fields.join(", ")}` };

  const groups = new Map<string, { key: Rec; vals: (string | number | null)[] }>();
  for (const r of rows) {
    const key: Rec = {};
    for (const g of groupBy) key[g] = g === "bucket" ? bucketOf(r[spec.time] as string) : r[g];
    const k = JSON.stringify(key);
    if (!groups.has(k)) groups.set(k, { key, vals: [] });
    groups.get(k)!.vals.push(mType === "count" ? 1 : r[mField]);
  }
  const result = [...groups.values()].map(({ key, vals }) => {
    let value: number;
    const nums = vals.map(Number).filter((x) => !Number.isNaN(x));
    switch (mType) {
      case "count": value = vals.length; break;
      case "count_distinct": value = new Set(vals.map(String)).size; break;
      case "sum": value = nums.reduce((x, y) => x + y, 0); break;
      case "avg": value = nums.length ? Math.round((nums.reduce((x, y) => x + y, 0) / nums.length) * 100) / 100 : 0; break;
      case "min": value = Math.min(...nums); break;
      default: value = Math.max(...nums);
    }
    return { ...key, value } as Rec & { value: number };
  });
  result.sort((x, y) => (groupBy.includes("bucket") ? String(x.bucket).localeCompare(String(y.bucket)) : y.value - x.value));
  const limit = Math.min(a.limit ?? 50, 200);
  if (a.table === "checkins" && !(a.filters ?? []).some((f) => f.field === "result" || f.field === "verification"))
    notes.push("Includes denied/pending/unverified records. Filter result=admitted and verification=verified for attendance, and use count_distinct:person_id for people.");
  if (a.table === "campaign_daily" && measure.includes("reach"))
    notes.push("Summed daily reach is not unique people (no cross-day dedup in source).");
  return {
    table: a.table,
    as_of: asOf,
    date_range: { from: a.date_from ?? "start of data", to },
    population: a.include_non_external ? "all person types" : "external people only",
    measure,
    group_by: groupBy,
    rows_matched: rows.length,
    groups_total: result.length,
    truncated: result.length > limit,
    result: result.slice(0, limit),
    notes,
  };
}
