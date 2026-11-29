/**
 * Regression check: the engine must reproduce numbers computed independently
 * (pandas) from the original RISA file. Run after `seed`:
 *   npx tsx scripts/check-metrics.ts
 */
import { getDataset } from "../src/lib/dataset";
import { computeSnapshot, computeFunnel, computeTrend } from "../src/lib/metrics";
import { evaluateRules, simulateBudgetShift } from "../src/lib/rules";
import { sql } from "../src/lib/db";

let failures = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}: got ${JSON.stringify(got)}${ok ? "" : `, want ${JSON.stringify(want)}`}`);
}

async function main() {
  const ds = await getDataset();
  const s = computeSnapshot(ds, "2025-04-20");
  eq("reach", s.totals.reach, 666297);
  eq("spend", s.totals.spend_inr, 274000);
  eq("identified external", s.totals.identified_people, 3625);
  eq("registered external", s.totals.registered_people, 2800);
  eq("verified attendees", s.totals.attendees, 2050);
  eq("walk-ins", s.totals.attendees_walk_in, 125);
  eq("show rate", s.totals.show_rate, 0.6875);
  eq("cost per attendee", s.totals.cost_per_attendee, 133.66);
  eq("attendees by day", s.totals.attendees_by_day, { "2025-04-12": 1430, "2025-04-13": 1345 });
  eq("final status", s.totals.status_counts, { confirmed: 2500, cancelled: 183, waitlisted: 88, interested: 29 });
  eq("target version", s.target?.target_version, "Attendee revised plan");
  const byName = Object.fromEntries(s.campaigns.map((c) => [c.campaign_name, c]));
  const want: Record<string, [number, number, number, number]> = {
    "Campus Ambassadors": [520, 390, 42000, 107.69],
    "College Partnerships": [450, 385, 31000, 80.52],
    "Community Groups": [200, 165, 16000, 96.97],
    "Creator Partners": [350, 175, 59000, 337.14],
    "Organic Search": [250, 195, 14000, 71.79],
    "Paid Social": [680, 340, 93000, 273.53],
    "Student Referrals": [350, 275, 19000, 69.09],
  };
  for (const [n, [regs, att, spend, cpa]] of Object.entries(want)) {
    const c = byName[n];
    eq(`${n} regs/att/spend/cpa`, [c.registered_people, c.attendees, c.spend_inr, c.cost_per_attendee], [regs, att, spend, cpa]);
  }
  eq("paid social opt-out", byName["Paid Social"].opt_out_rate, 0.1219);

  // as-of behaviour: before the event nobody has attended; launch target applies before 15 Mar
  const early = computeSnapshot(ds, "2025-03-01");
  eq("1 Mar attendees", early.totals.attendees, 0);
  eq("1 Mar target", early.target?.target_version, "Attendee launch plan");
  console.log("1 Mar snapshot:", {
    identified: early.totals.identified_people,
    registered: early.totals.registered_people,
    spend: early.totals.spend_inr,
    pacing: early.pacing,
  });
  const mid = computeSnapshot(ds, "2025-03-15");
  eq("15 Mar target", mid.target?.target_version, "Attendee revised plan");

  console.log("\nFunnel 20 Apr:", JSON.stringify((computeFunnel(ds, "2025-04-20").stages ?? []).map((x) => [x.stage, x.count, x.conversion_from_previous])));
  console.log("Trend regs (weekly to 10 Apr):", computeTrend(ds, "2025-04-10", "registrations").buckets.map((b) => `${b.to}:${b.value}`).join(" "));
  console.log("\nRules 15 Mar (non-keep):");
  for (const r of evaluateRules(ds, "2025-03-15").filter((r) => r.verdict !== "keep"))
    console.log(`  [${r.verdict}] ${r.bet} · ${r.applies_to} · ${r.metric} = ${r.value} (${r.evidence})`);
  console.log("\nWhat-if 15 Mar: move ₹20k Paid Social -> College Partnerships");
  const w = (b: "auto" | "last_edition_benchmark", d = "2025-03-15") => {
    const r = simulateBudgetShift(ds, d, "C02", "C04", 20000, b);
    return "error" in r ? r.error : `${d} ${r.show_rate_basis}: net regs ${r.net_registrations}, net attendees ${r.net_attendees}`;
  };
  console.log(" ", w("auto"));
  console.log(" ", w("last_edition_benchmark"));
  console.log(" ", w("auto", "2025-04-20"));

  console.log(failures ? `\n${failures} FAILURES` : "\nAll checks passed");
  await sql.end();
  process.exit(failures ? 1 : 0);
}
main();
