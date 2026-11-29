/**
 * Loads the RISA Attendee dataset (data/raw/*.csv, converted 1:1 from the
 * supplied xlsx) into Postgres, then seeds app tables.
 *
 *   npx tsx scripts/seed.ts            # schema + data + app defaults
 *
 * Import rules (from the dataset Read-me):
 *  - exact repeated stable IDs are import retries -> keep one, log the count
 *  - nothing else is altered; filtering (external only, verified admissions,
 *    latest status version) happens in the metrics engine, not here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import postgres from "postgres";

const DATA = path.join(process.cwd(), "data", "raw");
const sql = postgres(process.env.DATABASE_URL ?? "", { prepare: false, max: 1, onnotice: () => {} });

type Row = Record<string, string | number | boolean | null>;

function readCsv(file: string): Row[] {
  const rows = parse(readFileSync(path.join(DATA, file)), { columns: true, skip_empty_lines: true }) as Record<
    string,
    string
  >[];
  return rows.map((r) => {
    const o: Row = {};
    for (const [k, v] of Object.entries(r)) o[k] = v === "" ? null : v;
    return o;
  });
}

function dedupe(rows: Row[], key: string) {
  const seen = new Set<unknown>();
  const out: Row[] = [];
  for (const r of rows) {
    if (seen.has(r[key])) continue;
    seen.add(r[key]);
    out.push(r);
  }
  return { rows: out, removed: rows.length - out.length };
}

const INT_COLS = new Set([
  "impressions", "clicks", "reported_reach", "landing_page_sessions", "registration_starts",
  "marketing_spend_inr", "identified_external_people_goal", "registration_goal",
  "unique_external_visitors_goal", "marketing_budget_inr",
]);

function coerce(rows: Row[]) {
  return rows.map((r) => {
    const o: Row = { ...r };
    for (const k of Object.keys(o)) {
      if (INT_COLS.has(k) && o[k] !== null) o[k] = Number(o[k]);
      if (k === "fictional") o[k] = String(o[k]).toLowerCase() === "true";
    }
    return o;
  });
}

async function insert(table: string, rows: Row[]) {
  const chunk = 1000;
  for (let i = 0; i < rows.length; i += chunk) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await sql`insert into ${sql(table)} ${sql(rows.slice(i, i + chunk) as any)}`;
  }
}

async function main() {
  console.log("Applying schema…");
  await sql.unsafe(readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));

  const quality: { source_table: string; issue: string; rows_affected: number; detail: string }[] = [];
  const load = async (file: string, table: string, key: string | null) => {
    let rows = coerce(readCsv(file));
    if (key) {
      const d = dedupe(rows, key);
      rows = d.rows;
      if (d.removed)
        quality.push({
          source_table: table,
          issue: "duplicate_import_rows_removed",
          rows_affected: d.removed,
          detail: `Exact repeated ${key} values (import retries) counted once.`,
        });
    }
    await insert(table, rows);
    console.log(`  ${table}: ${rows.length}`);
    return rows;
  };

  console.log("Loading source tables…");
  await load("event.csv", "event", "event_name");
  await load("targets.csv", "targets", "effective_at");
  await load("campaigns.csv", "campaigns", "campaign_id");
  const daily = await load("campaign_daily.csv", "campaign_daily", "activity_id");
  const people = await load("people.csv", "people", "person_id");
  await load("lead_interactions.csv", "lead_interactions", "interaction_id");
  await load("registrations.csv", "registrations", "registration_id");
  await load("registration_history.csv", "registration_history", "history_id");
  const checkins = await load("checkins.csv", "checkins", "event_id");
  await load("field_guide.csv", "field_guide", null);

  // informational data-quality notes (nothing removed)
  const credits = daily.filter((r) => Number(r.marketing_spend_inr) < 0);
  if (credits.length)
    quality.push({
      source_table: "campaign_daily",
      issue: "vendor_credits",
      rows_affected: credits.length,
      detail: `Negative spend rows are vendor credits (net ₹${credits.reduce((s, r) => s + Number(r.marketing_spend_inr), 0)}); kept, as the field guide defines spend as debits less credits.`,
    });
  const nonExternal = people.filter((p) => p.person_type !== "external").length;
  quality.push({
    source_table: "people",
    issue: "non_external_people",
    rows_affected: nonExternal,
    detail: "internal, staff and test identities are excluded from all attendee metrics and targets.",
  });
  const unattributed = checkins.filter((c) => !c.campaign_id).length;
  quality.push({
    source_table: "checkins",
    issue: "unattributed_admissions",
    rows_affected: unattributed,
    detail: "Admission records with no campaign (walk-ins, staff, test). Walk-ins count as attendees but have no acquisition campaign.",
  });
  const notVerified = checkins.filter((c) => !(c.result === "admitted" && c.verification === "verified")).length;
  quality.push({
    source_table: "checkins",
    issue: "non_verified_admission_records",
    rows_affected: notVerified,
    detail: "denied / pending / unverified observations do not count as attendance.",
  });
  await insert("data_quality", quality);

  console.log("Seeding app tables…");
  await sql`insert into meta (key, value) values ('data_version', '1'), ('seeded_at', ${new Date().toISOString()})`;

  await sql`insert into team ${sql([
    { owner_id: "T03", owner_name: "Meera Iyer", role: "Partnerships & ambassadors lead" },
    { owner_id: "T04", owner_name: "Arjun Verma", role: "Paid & organic acquisition lead" },
    { owner_id: "T05", owner_name: "Nisha Rao", role: "Creators & communities lead" },
    { owner_id: "T06", owner_name: "Dev Malhotra", role: "Referrals lead" },
  ])}`;

  await sql`insert into settings ${sql([
    { key: "venue_capacity_per_day", value: 3500, label: "Venue capacity per day", source: "deck" },
    { key: "guardrail_max_cost_per_attendee", value: 200, label: "Guardrail: pause above this ₹ per attendee", source: "deck" },
    { key: "guardrail_min_show_rate", value: 0.55, label: "Guardrail: pause below this show rate", source: "deck" },
    { key: "guardrail_max_optout_rate", value: 0.05, label: "Guardrail: pause above this opt-out rate", source: "deck" },
    { key: "pacing_behind_threshold", value: 0.1, label: "Pacing: flag when this far behind plan", source: "deck" },
    { key: "watch_max_cancel_rate", value: 0.1, label: "Pre-event watch: cancellations above this share", source: "assumption" },
    { key: "planning_show_rate", value: 0.69, label: "Show rate assumed for pre-event projections", source: "dataset" },
    { key: "base_target_attendees", value: 2711, label: "2026 base target (verified attendees)", source: "deck" },
    { key: "stretch_target_attendees", value: 4236, label: "2026 stretch target (verified attendees)", source: "deck" },
  ])}`;

  // Per-campaign budgets are NOT in the dataset (only the total). Seed an
  // explicit, editable assumption: split the ₹3,00,000 revised budget pro-rata
  // to each campaign's 2025 net spend.
  const spend = await sql<{ campaign_id: string; spend: number }[]>`
    select campaign_id, sum(marketing_spend_inr)::int as spend from campaign_daily group by 1`;
  const total = spend.reduce((s, r) => s + r.spend, 0);
  const [{ budget }] = await sql<{ budget: number }[]>`
    select marketing_budget_inr as budget from targets order by effective_at desc limit 1`;
  await sql`insert into campaign_settings ${sql(
    spend.map((r) => ({
      campaign_id: r.campaign_id,
      status: "active",
      budget_inr: Math.round((budget * r.spend) / total / 1000) * 1000,
      notes: "Assumption: pro-rata split of the revised total budget by 2025 spend share. Edit to your plan.",
    })),
  )}`;

  await sql`insert into change_log (actor, entity, action, detail)
    values ('import', 'dataset', 'seed', ${sql.json({ quality } as unknown as postgres.JSONValue)})`;

  console.log("Data quality:", quality.map((q) => `${q.source_table}.${q.issue}=${q.rows_affected}`).join(", "));
  await sql.end();
}

main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
