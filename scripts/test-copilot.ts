/**
 * Offline test of the copilot pipeline (no API key needed):
 *  1. tool outputs for representative questions, incl. ones the data can't answer
 *  2. the agent loop with a scripted model: diagnose -> draft task -> confirm -> task saved
 *  3. data change: edit spend, metrics and tool answers update
 *   npx tsx scripts/test-copilot.ts   (run seed first)
 */
import type { Content } from "@google/genai";
import { sql, bumpDataVersion } from "../src/lib/db";
import { getDataset } from "../src/lib/dataset";
import { runTool, type Draft } from "../src/lib/copilot/tools";
import { runCopilot, type ChatModel, type ModelTurn } from "../src/lib/copilot/agent";
import { confirmDraft } from "../src/lib/mutations";

let fails = 0;
const check = (label: string, cond: boolean, info?: unknown) => {
  if (!cond) fails++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && info !== undefined ? ` -> ${JSON.stringify(info).slice(0, 300)}` : ""}`);
};

async function tool(name: string, args: Record<string, unknown>, asOf = "2025-04-20") {
  const ds = await getDataset();
  const drafts: Draft[] = [];
  const r = (await runTool(name, args, { ds, asOf, drafts })) as Record<string, unknown>;
  return { r, drafts };
}

async function main() {
  // ---------- 1. tools ----------
  let { r } = await tool("aggregate_records", {
    table: "interactions",
    measure: "count_distinct:person_id",
    filters: [{ field: "event_type", op: "eq", value: "brochure_download" }],
    group_by: ["campaign_name"],
  });
  check("brochure downloads by campaign", Array.isArray(r.result) && (r.result as unknown[]).length === 7, r);

  ({ r } = await tool("aggregate_records", {
    table: "checkins",
    measure: "count_distinct:person_id",
    filters: [
      { field: "result", op: "eq", value: "admitted" },
      { field: "verification", op: "eq", value: "verified" },
      { field: "source", op: "eq", value: "manual" },
    ],
  }));
  console.log("   manual verified attendees:", JSON.stringify(r.result));

  ({ r } = await tool("aggregate_records", { table: "people", filters: [{ field: "college", op: "eq", value: "IIT" }] }));
  check("unknown field 'college' is rejected with field list", typeof r.error === "string" && r.error.includes("does not exist"), r);

  ({ r } = await tool("aggregate_records", {
    table: "registrations",
    group_by: ["status_as_of"],
    time_bucket: "month",
  }, "2025-03-31"));
  check("registrations by month and status as of 31 Mar", (r.result as unknown[]).length > 0, r);
  console.log("  ", JSON.stringify(r.result));

  ({ r } = await tool("aggregate_records", { table: "registrations", date_to: "2025-05-30" }, "2025-03-01"));
  check("date_to clamped to as-of", (r.notes as string[]).some((n) => n.includes("clamped")), r);

  ({ r } = await tool("calculate", { expression: "93000 / 340 - 31000/385" }));
  check("calculate", (r as { result: number }).result === 193.009931, r);

  ({ r } = await tool("get_data_dictionary", {}));
  check("dictionary lists missing college field", (r.not_in_data as string[]).some((x) => x.includes("college")));

  ({ r } = await tool("get_campaign_performance", { campaign: "paid social" }));
  check("campaign resolve by name", (r.campaigns as { campaign_id: string }[])[0]?.campaign_id === "C02", r);

  ({ r } = await tool("get_campaign_performance", { campaign: "TikTok" }));
  check("unknown campaign rejected", typeof r.error === "string", r);

  ({ r } = await tool("simulate_budget_shift", { from_campaign: "Paid Social", to_campaign: "College Partnerships", amount_inr: 20000 }));
  check("what-if post-event uses actual show rates", r.show_rate_basis === "actual" && (r.net_attendees as number) > 0, r);

  ({ r } = await tool("evaluate_rules", { only_flags: true }, "2025-03-15"));
  const flags = r.results as { rule_id: string; verdict: string }[];
  check("15 Mar: pacing behind flagged", flags.some((f) => f.rule_id === "pacing_registrations" && f.verdict === "change"), flags);
  check("15 Mar: paid social opt-out paused", flags.some((f) => f.rule_id === "guardrail_optout_C02" && f.verdict === "pause"));

  const { drafts: d1, r: pr } = await tool("propose_task", { title: "x", owner: "Batman", rationale: "y" });
  check("propose_task rejects unknown owner", typeof pr.error === "string" && d1.length === 0, pr);

  // ---------- 2. scripted agent loop ----------
  const script: ((contents: Content[]) => ModelTurn)[] = [
    () => ({
      text: "",
      calls: [
        { name: "evaluate_rules", args: { only_flags: true } },
        { name: "get_campaign_performance", args: { sort_by: "opt_out_rate" } },
      ],
      raw: { role: "model", parts: [{ functionCall: { name: "evaluate_rules", args: {} } }] },
    }),
    (contents) => {
      const last = contents[contents.length - 1];
      const got = (last.parts ?? []).map((p) => p.functionResponse?.name).join(",");
      if (got !== "evaluate_rules,get_campaign_performance") throw new Error(`tool results not passed back: ${got}`);
      return {
        text: "",
        calls: [
          {
            name: "propose_task",
            args: {
              title: "Cut broad Paid Social targeting; move ₹20k to College Partnerships",
              campaign: "Paid Social",
              due_date: "2025-03-20",
              priority: "high",
              rationale: "Paid Social opt-out 9.5% > 5% guardrail; pacing 0.51 of required.",
            },
          },
        ],
        raw: { role: "model", parts: [{ functionCall: { name: "propose_task", args: {} } }] },
      };
    },
    () => ({
      text: "Paid Social breaches the opt-out guardrail. I've drafted a task — confirm the card to save it.",
      calls: [],
      raw: { role: "model", parts: [{ text: "…" }] },
    }),
  ];
  let i = 0;
  const fake: ChatModel = { name: "scripted", generate: async (c) => script[i++](c) };
  const ds = await getDataset();
  const out = await runCopilot({ model: fake, ds, asOf: "2025-03-15", history: [], message: "Why are we behind?" });
  check("agent ran 3 tool calls", out.trace.length === 3 && out.trace.every((t) => t.ok), out.trace);
  check("agent produced 1 draft", out.drafts.length === 1, out.drafts);
  check("draft owner defaults to campaign owner (Arjun T04)", out.drafts[0]?.payload.owner_id === "T04", out.drafts[0]);
  const tasksBefore = ds.tasks.length;
  await confirmDraft(out.drafts[0]);
  const ds2 = await getDataset();
  check("confirmed draft saved as copilot task", ds2.tasks.length === tasksBefore + 1 && ds2.tasks.at(-1)?.source === "copilot");
  check("data version bumped", ds2.version !== ds.version);
  ({ r } = await tool("list_tasks", { owner: "Arjun" }, "2025-03-15"));
  check("list_tasks sees new task", (r.count as number) >= 1, r);

  // ---------- 3. data change propagates ----------
  const before = ((await tool("get_campaign_performance", { campaign: "C04" })).r.campaigns as { cost_per_attendee: number }[])[0].cost_per_attendee;
  await sql`update campaign_daily set marketing_spend_inr = marketing_spend_inr + 38500 where activity_id = (select activity_id from campaign_daily where campaign_id='C04' order by activity_date limit 1)`;
  await bumpDataVersion();
  const after = ((await tool("get_campaign_performance", { campaign: "C04" })).r.campaigns as { cost_per_attendee: number }[])[0].cost_per_attendee;
  check(`College Partnerships CPA updates after spend edit (${before} -> ${after})`, after === 180.52, { before, after });
  ({ r } = await tool("evaluate_rules", { only_flags: true }));
  check("guardrail does not yet trip at ₹180", !(r.results as { rule_id: string }[]).some((x) => x.rule_id === "guardrail_cpa_C04"));

  console.log(fails ? `\n${fails} FAILURES` : "\nAll copilot checks passed");
  await sql.end();
  process.exit(fails ? 1 : 0);
}
main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
