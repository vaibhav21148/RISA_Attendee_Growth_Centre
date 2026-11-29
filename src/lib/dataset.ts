/**
 * In-memory copy of the database, rebuilt whenever `meta.data_version` changes.
 * Every metric (dashboard and copilot) is computed from this one object, so a
 * single edit is reflected everywhere on the next request.
 */
import { sql } from "./db";

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** 'YYYY-MM-DD' (IST calendar day) for an instant. */
export function istDay(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}
/** End of an IST calendar day, inclusive cutoff, as epoch ms. */
export function endOfIstDay(day: string): number {
  return Date.parse(`${day}T23:59:59.999+05:30`);
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

export interface EventInfo {
  event_name: string;
  history_start: string;
  history_end: string;
  event_starts_at: number;
  event_ends_at: number;
  event_start_day: string;
  event_end_day: string;
}
export interface Target {
  effective_at: number;
  identified_external_people_goal: number;
  registration_goal: number;
  unique_external_visitors_goal: number;
  marketing_budget_inr: number;
  target_version: string;
}
export interface Campaign {
  campaign_id: string;
  campaign_name: string;
  channel: string;
  target_audience: string | null;
  objective: string | null;
  owner_id: string;
  owner_name: string;
  planned_start_day: string | null;
  planned_end_day: string | null;
  status: string;
  budget_inr: number | null;
  notes: string | null;
}
export interface DailyRow {
  activity_id: string;
  campaign_id: string;
  day: string;
  impressions: number;
  clicks: number;
  reach: number;
  sessions: number;
  reg_starts: number;
  spend: number;
  platform: string | null;
}
export interface Person {
  person_id: string;
  person_name: string | null;
  person_type: string;
  first_seen: number;
  first_touch_source: string | null;
  first_campaign_id: string | null;
}
export interface Interaction {
  interaction_id: string;
  person_id: string;
  campaign_id: string | null;
  at: number;
  event_type: string;
}
export interface Registration {
  registration_id: string;
  person_id: string;
  campaign_id: string | null;
  at: number;
}
export interface StatusVersion {
  history_id: string;
  registration_id: string;
  at: number;
  status: string;
}
export interface Checkin {
  event_id: string;
  person_id: string;
  registration_id: string | null;
  campaign_id: string | null;
  at: number;
  result: string;
  verification: string;
  source: string | null;
}
export interface Setting {
  key: string;
  value: number;
  label: string;
  source: string;
}
export interface TeamMember {
  owner_id: string;
  owner_name: string;
  role: string | null;
}
export interface Task {
  id: number;
  title: string;
  description: string | null;
  campaign_id: string | null;
  owner_id: string | null;
  due_date: string | null;
  status: string;
  priority: string;
  source: string;
  rationale: string | null;
  created_at: string;
  updated_at: string;
}

export interface Dataset {
  version: string;
  event: EventInfo;
  targets: Target[];
  campaigns: Campaign[];
  daily: DailyRow[];
  people: Person[];
  peopleById: Map<string, Person>;
  externalIds: Set<string>;
  interactions: Interaction[];
  registrations: Registration[];
  statusHistory: StatusVersion[]; // sorted by time
  checkins: Checkin[];
  settings: Record<string, Setting>;
  team: TeamMember[];
  tasks: Task[];
  fieldGuide: { source_table: string; field: string; data_type: string; meaning: string }[];
  dataQuality: { source_table: string; issue: string; rows_affected: number; detail: string }[];
  loadedAt: number;
}

const ms = (d: Date | string | null) => (d === null ? NaN : new Date(d).getTime());

export class NotSeededError extends Error {
  constructor() {
    super("The database is empty. Load the RISA dataset first (README: Load the data).");
  }
}

let cache: Dataset | null = null;
let loading: Promise<Dataset> | null = null;

export async function getDataset(): Promise<Dataset> {
  let rows: { value: string }[];
  try {
    rows = await sql<{ value: string }[]>`select value from meta where key = 'data_version'`;
  } catch (e) {
    if (/relation "meta" does not exist/.test((e as Error).message)) throw new NotSeededError();
    throw e;
  }
  if (!rows.length) throw new NotSeededError();
  const version = rows[0].value;
  if (cache && cache.version === version) return cache;
  if (!loading) {
    // a hung query must not block every later request on this server instance
    loading = withTimeout(loadDataset(version), 20000, "Loading the dataset").finally(() => {
      loading = null;
    });
  }
  cache = await loading;
  return cache;
}

/** Named queries for the in-memory dataset (also timed by /api/health?deep=1). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const DATASET_QUERIES: [string, () => Promise<any[]>][] = [
  ["event", () => sql`select event_name, history_start::text, history_end::text, event_starts_at, event_ends_at from event limit 1`],
  ["targets", () => sql`select * from targets order by effective_at`],
  ["campaigns", () => sql`select c.*, s.status, s.budget_inr, s.notes,
               (c.planned_start_at at time zone 'Asia/Kolkata')::date::text as planned_start_day,
               (c.planned_end_at at time zone 'Asia/Kolkata')::date::text as planned_end_day
        from campaigns c left join campaign_settings s using (campaign_id) order by c.campaign_id`],
  ["daily", () => sql`select activity_id, campaign_id, activity_date::text as day, impressions, clicks, reported_reach as reach,
               landing_page_sessions as sessions, registration_starts as reg_starts, marketing_spend_inr as spend, platform
        from campaign_daily`],
  ["people", () => sql`select person_id, person_name, person_type, first_seen_at, first_touch_source, first_campaign_id from people`],
  ["interactions", () => sql`select interaction_id, person_id, campaign_id, occurred_at, event_type from lead_interactions`],
  ["registrations", () => sql`select registration_id, person_id, campaign_id, registered_at from registrations`],
  ["history", () => sql`select history_id, registration_id, effective_at, status from registration_history order by effective_at, history_id`],
  ["checkins", () => sql`select event_id, person_id, registration_id, campaign_id, occurred_at, result, verification, source from checkins`],
  ["settings", () => sql`select key, value, label, source from settings`],
  ["team", () => sql`select owner_id, owner_name, role from team order by owner_id`],
  ["tasks", () => sql`select id, title, description, campaign_id, owner_id, due_date::text, status, priority, source, rationale,
               created_at::text, updated_at::text from tasks order by id`],
  ["fieldGuide", () => sql`select source_table, field, data_type, meaning from field_guide`],
  ["dataQuality", () => sql`select source_table, issue, rows_affected, detail from data_quality`],
];

export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<T>((_, rej) => {
      t = setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/** Run the dataset queries a few at a time (the Supabase pooler dislikes bursts). */
async function runQueries(concurrency = 3) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Record<string, any[]> = {};
  const queue = [...DATASET_QUERIES];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let q = queue.shift(); q; q = queue.shift()) out[q[0]] = await q[1]();
    }),
  );
  return out;
}

async function loadDataset(version: string): Promise<Dataset> {
  const r = await runQueries();
  const [eventRows, targets, campaigns, daily, people, interactions, registrations, history, checkins, settings, team, tasks, fieldGuide, dataQuality] = [
    r.event, r.targets, r.campaigns, r.daily, r.people, r.interactions, r.registrations, r.history, r.checkins,
    r.settings, r.team, r.tasks, r.fieldGuide, r.dataQuality,
  ];

  const e = eventRows[0];
  const event: EventInfo = {
    event_name: e.event_name,
    history_start: e.history_start,
    history_end: e.history_end,
    event_starts_at: ms(e.event_starts_at),
    event_ends_at: ms(e.event_ends_at),
    event_start_day: istDay(ms(e.event_starts_at)),
    event_end_day: istDay(ms(e.event_ends_at)),
  };

  const peopleArr: Person[] = people.map((p) => ({
    person_id: p.person_id,
    person_name: p.person_name,
    person_type: p.person_type,
    first_seen: ms(p.first_seen_at),
    first_touch_source: p.first_touch_source,
    first_campaign_id: p.first_campaign_id,
  }));

  return {
    version,
    event,
    targets: targets.map((t) => ({
      effective_at: ms(t.effective_at),
      identified_external_people_goal: Number(t.identified_external_people_goal),
      registration_goal: Number(t.registration_goal),
      unique_external_visitors_goal: Number(t.unique_external_visitors_goal),
      marketing_budget_inr: Number(t.marketing_budget_inr),
      target_version: t.target_version,
    })),
    campaigns: campaigns.map((c) => ({
      campaign_id: c.campaign_id,
      campaign_name: c.campaign_name,
      channel: c.channel,
      target_audience: c.target_audience,
      objective: c.objective,
      owner_id: c.owner_id,
      owner_name: c.owner_name,
      planned_start_day: c.planned_start_day,
      planned_end_day: c.planned_end_day,
      status: c.status ?? "active",
      budget_inr: c.budget_inr === null ? null : Number(c.budget_inr),
      notes: c.notes,
    })),
    daily: daily.map((d) => ({
      activity_id: d.activity_id,
      campaign_id: d.campaign_id,
      day: d.day,
      impressions: d.impressions,
      clicks: d.clicks,
      reach: d.reach,
      sessions: d.sessions,
      reg_starts: d.reg_starts,
      spend: d.spend,
      platform: d.platform,
    })),
    people: peopleArr,
    peopleById: new Map(peopleArr.map((p) => [p.person_id, p])),
    externalIds: new Set(peopleArr.filter((p) => p.person_type === "external").map((p) => p.person_id)),
    interactions: interactions.map((i) => ({
      interaction_id: i.interaction_id,
      person_id: i.person_id,
      campaign_id: i.campaign_id,
      at: ms(i.occurred_at),
      event_type: i.event_type,
    })),
    registrations: registrations.map((r) => ({
      registration_id: r.registration_id,
      person_id: r.person_id,
      campaign_id: r.campaign_id,
      at: ms(r.registered_at),
    })),
    statusHistory: history.map((h) => ({
      history_id: h.history_id,
      registration_id: h.registration_id,
      at: ms(h.effective_at),
      status: h.status,
    })),
    checkins: checkins.map((c) => ({
      event_id: c.event_id,
      person_id: c.person_id,
      registration_id: c.registration_id,
      campaign_id: c.campaign_id,
      at: ms(c.occurred_at),
      result: c.result,
      verification: c.verification,
      source: c.source,
    })),
    settings: Object.fromEntries(
      settings.map((s) => [s.key, { key: s.key, value: Number(s.value), label: s.label, source: s.source }]),
    ),
    team: team as unknown as TeamMember[],
    tasks: tasks as unknown as Task[],
    fieldGuide: fieldGuide as unknown as Dataset["fieldGuide"],
    dataQuality: dataQuality as unknown as Dataset["dataQuality"],
    loadedAt: Date.now(),
  };
}
