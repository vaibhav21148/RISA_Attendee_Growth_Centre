/**
 * Copilot tools. Every number the copilot states must come from one of these.
 * Read tools call the same metrics engine as the dashboard. Write tools only
 * create DRAFTS; nothing is saved until the user confirms in the UI.
 */
import { sql } from "../db";
import { type Dataset } from "../dataset";
import { computeFunnel, computeSnapshot, computeTrend, type TrendMetric } from "../metrics";
import { evaluateRules, simulateBudgetShift } from "../rules";
import { AGG_TABLES, aggregateRecords, type AggArgs } from "./aggregate";
import { calculate } from "./calc";

export interface Draft {
  draft_id: string;
  kind: "create_task" | "update_task" | "update_campaign";
  summary: string;
  details?: string;
  payload: Record<string, unknown>;
  rationale: string;
}

const DATE = { type: "string", description: "IST date YYYY-MM-DD. Defaults to the app's as-of date." };
const CAMPAIGN_ID = {
  type: "string",
  description: "Campaign id (C01..) or exact campaign name. Omit for all campaigns.",
};

export const toolDeclarations = [
  {
    name: "get_overview",
    description:
      "Headline status at the as-of date: phase, days to event, target version in force, totals (reach, spend, identified, registered, status mix, attendees, walk-ins, show rate, cost per attendee, peak day vs capacity, opt-outs), progress vs each target, and pacing/projection with its assumptions.",
    parametersJsonSchema: { type: "object", properties: { as_of: DATE } },
  },
  {
    name: "get_campaign_performance",
    description:
      "Per-campaign KPIs at the as-of date: owner, status, allocated budget, spend, budget used, reach, CTR, identified, registered, registration rate, status mix, cancel rate, attendees, show rate, cost per identified/registration/attendee (or projected cost per attendee pre-event), opt-out rate, shares of registrations/attendees/spend, registrations last 7 days vs previous 7. Use to compare, rank and diagnose campaigns.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        as_of: DATE,
        campaign: CAMPAIGN_ID,
        sort_by: {
          type: "string",
          description: "Optional KPI key to sort descending, e.g. cost_per_attendee, show_rate, registered_people, spend_inr.",
        },
      },
    },
  },
  {
    name: "get_funnel",
    description:
      "Stage counts and stage-to-stage conversion (impressions → clicks → landing sessions → form starts → identified people → registered people → attended registrants) for all campaigns or one, plus the weakest person-level step.",
    parametersJsonSchema: { type: "object", properties: { as_of: DATE, campaign: CAMPAIGN_ID } },
  },
  {
    name: "get_trend",
    description:
      "Time series in weekly (7-day blocks ending on as_of) or daily buckets for one metric, overall or for one campaign, with the latest-vs-previous change. Use to explain what is changing and when.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        as_of: DATE,
        metric: {
          type: "string",
          enum: ["registrations", "identified_people", "spend_inr", "reach", "clicks", "form_starts", "opt_outs", "cancellations", "attendees"],
        },
        campaign: CAMPAIGN_ID,
        granularity: { type: "string", enum: ["week", "day"] },
        periods: { type: "integer", description: "Number of buckets (default 6)." },
      },
      required: ["metric"],
    },
  },
  {
    name: "evaluate_rules",
    description:
      "Evaluate the strategy's scale/change/stop rules and guardrails (cost per attendee > ₹200, show < 55%, opt-out > 5%, pacing, and bet-specific rules) at the as-of date. Each result has value, thresholds, verdict, evidence, whether it is actual/projected/proxy, and any missing data.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        as_of: DATE,
        only_flags: { type: "boolean", description: "If true, return only results whose verdict is not 'keep'." },
      },
    },
  },
  {
    name: "simulate_budget_shift",
    description:
      "What-if: move ₹amount of spend from one campaign to another and estimate the change in registrations and attendees using the deck's diminishing-returns model (2x spend = 1.68x sign-ups). Returns the model, assumptions and caveats. This is an estimate, not data.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        as_of: DATE,
        from_campaign: { type: "string", description: "Campaign id or name to take budget from." },
        to_campaign: { type: "string", description: "Campaign id or name to give budget to." },
        amount_inr: { type: "number" },
        show_rate_basis: {
          type: "string",
          enum: ["auto", "planning", "last_edition_benchmark"],
          description:
            "auto = actual show rates after the event, planning setting before it. last_edition_benchmark = each channel's final show rate from the full dataset (label it as a benchmark).",
        },
      },
      required: ["from_campaign", "to_campaign", "amount_inr"],
    },
  },
  {
    name: "aggregate_records",
    description:
      "Flexible count/sum over raw records for questions the other tools don't cover. Tables: " +
      Object.entries(AGG_TABLES)
        .map(([t, s]) => `${t} [${s.fields.join(", ")}] (${s.about})`)
        .join(" | ") +
      ". Respects the as-of cutoff and counts external people only unless include_non_external is true.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        as_of: DATE,
        table: { type: "string", enum: Object.keys(AGG_TABLES) },
        measure: {
          type: "string",
          description: "count | count_distinct:<field> | sum:<field> | avg:<field> | min:<field> | max:<field>",
        },
        filters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              field: { type: "string" },
              op: { type: "string", enum: ["eq", "neq", "in", "not_in", "contains", "gte", "lte", "is_empty", "not_empty"] },
              value: { type: "string", description: "Value to compare. For in/not_in use a comma-separated list. Numbers as strings are fine." },
            },
            required: ["field", "op"],
          },
        },
        group_by: { type: "array", items: { type: "string" } },
        date_from: { type: "string", description: "YYYY-MM-DD inclusive, on the table's day field." },
        date_to: { type: "string", description: "YYYY-MM-DD inclusive; cannot exceed as_of." },
        time_bucket: { type: "string", enum: ["day", "week", "month"] },
        include_non_external: { type: "boolean" },
        limit: { type: "integer" },
      },
      required: ["table"],
    },
  },
  {
    name: "calculate",
    description:
      "Evaluate an arithmetic expression exactly (+ - * / ^ %, parentheses). Use for ANY arithmetic on numbers from other tools instead of computing mentally.",
    parametersJsonSchema: {
      type: "object",
      properties: { expression: { type: "string" } },
      required: ["expression"],
    },
  },
  {
    name: "get_data_dictionary",
    description:
      "What data exists: tables, fields and meanings (from the dataset field guide), metric definitions, fields that do NOT exist, editable planning assumptions with their source (deck / dataset / assumption), and import data-quality notes. Call this before saying something can or cannot be answered.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "list_tasks",
    description: "List execution tasks with owner, campaign, due date, status, priority and source (manual or copilot).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["todo", "in_progress", "blocked", "done", "open"] },
        owner: { type: "string", description: "Owner id or name." },
        campaign: CAMPAIGN_ID,
        overdue_only: { type: "boolean" },
      },
    },
  },
  {
    name: "get_recent_changes",
    description:
      "Audit log of recent edits to data, campaigns, settings and tasks (who/what/when). Use when asked what changed or why numbers moved.",
    parametersJsonSchema: { type: "object", properties: { limit: { type: "integer" } } },
  },
  {
    name: "propose_task",
    description:
      "Draft a new task for the execution board. Does NOT save it: the user must click Confirm. Include the evidence in rationale.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        campaign: { type: "string", description: "Campaign id or name (optional)." },
        owner: { type: "string", description: "Owner id or name (T03 Meera Iyer, T04 Arjun Verma, T05 Nisha Rao, T06 Dev Malhotra)." },
        due_date: { type: "string", description: "YYYY-MM-DD" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        rationale: { type: "string", description: "Data evidence behind the task, with numbers." },
      },
      required: ["title", "rationale"],
    },
  },
  {
    name: "propose_task_update",
    description: "Draft a change to an existing task (status, owner, due date, priority). Requires user confirmation.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        task_id: { type: "integer" },
        status: { type: "string", enum: ["todo", "in_progress", "blocked", "done"] },
        owner: { type: "string" },
        due_date: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        rationale: { type: "string" },
      },
      required: ["task_id", "rationale"],
    },
  },
  {
    name: "propose_campaign_change",
    description:
      "Draft a change to a campaign's status (active/paused/stopped/planned) or allocated budget. Requires user confirmation.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        campaign: { type: "string" },
        status: { type: "string", enum: ["planned", "active", "paused", "stopped"] },
        budget_inr: { type: "number" },
        rationale: { type: "string" },
      },
      required: ["campaign", "rationale"],
    },
  },
];

// ---------------------------------------------------------------------------

export const NOT_IN_DATA = [
  "college / institution of a person (so no per-college sign-ups)",
  "age, gender, year of study, course or any demographic",
  "city, locality or distance to venue",
  "ticket price, revenue, deposits or payments",
  "sponsor data (this is the attendee track)",
  "individual ambassador/rep identities or counts",
  "who referred whom (referral links, inviter IDs)",
  "contact details, device or browser",
  "WhatsApp messages (only email nurture events exist)",
  "previous or future editions; 2026 actuals",
  "event programme / which sessions people attended inside the venue",
  "per-campaign budget allocations (only total budget is in the dataset; allocations in the app are editable assumptions)",
  "unique (deduplicated) reach across days",
];

function resolveCampaign(ds: Dataset, v?: string | null) {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  return (
    ds.campaigns.find((c) => c.campaign_id.toLowerCase() === s) ??
    ds.campaigns.find((c) => c.campaign_name.toLowerCase() === s) ??
    ds.campaigns.find((c) => c.campaign_name.toLowerCase().includes(s) || c.channel.toLowerCase() === s) ??
    undefined
  );
}
function resolveOwner(ds: Dataset, v?: string | null) {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  return (
    ds.team.find((t) => t.owner_id.toLowerCase() === s) ??
    ds.team.find((t) => t.owner_name.toLowerCase() === s) ??
    ds.team.find((t) => t.owner_name.toLowerCase().split(" ").some((p) => p === s)) ??
    undefined
  );
}
const validDate = (d?: string) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);

let draftSeq = 0;
const newDraftId = () => `d${Date.now().toString(36)}${(draftSeq++).toString(36)}`;

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: { ds: Dataset; asOf: string; drafts: Draft[] },
): Promise<unknown> {
  const { ds, drafts } = ctx;
  const asOf = typeof args.as_of === "string" && validDate(args.as_of) ? args.as_of : ctx.asOf;
  const campArg = args.campaign as string | undefined;
  const camp = resolveCampaign(ds, campArg);
  if (campArg && camp === undefined && name !== "propose_task")
    return { error: `No campaign matches '${campArg}'. Campaigns: ${ds.campaigns.map((c) => `${c.campaign_id} ${c.campaign_name}`).join("; ")}` };

  switch (name) {
    case "get_overview": {
      const s = computeSnapshot(ds, asOf);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { campaigns, ...rest } = s;
      return rest;
    }
    case "get_campaign_performance": {
      const s = computeSnapshot(ds, asOf);
      let rows = camp ? s.campaigns.filter((c) => c.campaign_id === camp.campaign_id) : s.campaigns;
      const key = args.sort_by as string | undefined;
      if (key && rows.length && key in rows[0])
        rows = [...rows].sort(
          (a, b) => Number((b as unknown as Record<string, number>)[key] ?? -Infinity) - Number((a as unknown as Record<string, number>)[key] ?? -Infinity),
        );
      return {
        as_of: asOf,
        phase: s.phase,
        note:
          s.phase === "campaigning" || s.phase === "before_campaigns"
            ? "Pre-event: show rate and actual cost per attendee do not exist yet; projected_cost_per_attendee uses the planning show rate."
            : "Post-event: show rate and cost per attendee are actuals.",
        walk_in_attendees_without_campaign: s.walk_ins.attendees,
        campaigns: rows,
      };
    }
    case "get_funnel":
      return computeFunnel(ds, asOf, camp?.campaign_id ?? null);
    case "get_trend":
      return computeTrend(ds, asOf, args.metric as TrendMetric, {
        campaignId: camp?.campaign_id ?? null,
        granularity: (args.granularity as "day" | "week") ?? "week",
        periods: args.periods as number | undefined,
      });
    case "evaluate_rules": {
      const r = evaluateRules(ds, asOf);
      return { as_of: asOf, results: args.only_flags ? r.filter((x) => x.verdict !== "keep") : r };
    }
    case "simulate_budget_shift": {
      const a = resolveCampaign(ds, args.from_campaign as string);
      const b = resolveCampaign(ds, args.to_campaign as string);
      if (!a || !b) return { error: `Unknown campaign: ${!a ? args.from_campaign : args.to_campaign}` };
      return simulateBudgetShift(
        ds,
        asOf,
        a.campaign_id,
        b.campaign_id,
        Number(args.amount_inr),
        (args.show_rate_basis as "auto" | "planning" | "last_edition_benchmark") ?? "auto",
      );
    }
    case "aggregate_records":
      return aggregateRecords(ds, asOf, args as unknown as AggArgs);
    case "calculate":
      return calculate(String(args.expression ?? ""));
    case "get_data_dictionary":
      return {
        coverage: `${ds.event.event_name} (fictional). Records ${ds.event.history_start} to ${ds.event.history_end}; event ${ds.event.event_start_day} to ${ds.event.event_end_day}.`,
        definitions: {
          identified_people: "distinct external people first seen on/before the date (first-touch campaign)",
          registered_people: "distinct external people with a registration created on/before the date (registration's campaign)",
          verified_attendees: "distinct external people with an admitted+verified check-in on/before the date; includes walk-ins",
          walk_ins: "verified attendees with no registration (no campaign)",
          show_rate: "registered people who attended / registered people (only after the event starts)",
          cost_per_attendee: "net spend / verified attendees attributed to the campaign via registration",
          opt_out_rate: "distinct people with an opted_out action / identified people",
          spend: "net posted spend (debits less vendor credits) by activity date",
          reach: "platform-reported daily reach summed; NOT unique people",
        },
        tables: ds.fieldGuide.reduce<Record<string, string[]>>((acc, f) => {
          (acc[f.source_table] ??= []).push(`${f.field}: ${f.meaning}`);
          return acc;
        }, {}),
        not_in_data: NOT_IN_DATA,
        planning_assumptions: Object.values(ds.settings),
        campaign_budget_allocations: ds.campaigns.map((c) => ({ campaign: c.campaign_name, budget_inr: c.budget_inr, note: c.notes })),
        data_quality: ds.dataQuality,
        team: ds.team,
        campaigns: ds.campaigns.map((c) => ({ id: c.campaign_id, name: c.campaign_name, channel: c.channel, owner: c.owner_name, audience: c.target_audience, status: c.status })),
      };
    case "list_tasks": {
      const owner = resolveOwner(ds, args.owner as string | undefined);
      if (args.owner && !owner) return { error: `No team member matches '${args.owner}'.` };
      let t = ds.tasks;
      if (args.status === "open") t = t.filter((x) => x.status !== "done");
      else if (args.status) t = t.filter((x) => x.status === args.status);
      if (owner) t = t.filter((x) => x.owner_id === owner.owner_id);
      if (camp) t = t.filter((x) => x.campaign_id === camp.campaign_id);
      if (args.overdue_only) t = t.filter((x) => x.status !== "done" && x.due_date && x.due_date < asOf);
      return {
        as_of: asOf,
        count: t.length,
        tasks: t.map((x) => ({
          ...x,
          owner_name: ds.team.find((m) => m.owner_id === x.owner_id)?.owner_name ?? null,
          campaign_name: ds.campaigns.find((c) => c.campaign_id === x.campaign_id)?.campaign_name ?? null,
          overdue: x.status !== "done" && !!x.due_date && x.due_date < asOf,
        })),
      };
    }
    case "get_recent_changes": {
      const n = Math.min(Number(args.limit ?? 15), 50);
      const rows = await sql`select at, actor, entity, entity_id, action, detail from change_log order by id desc limit ${n}`;
      return { changes: rows };
    }
    case "propose_task": {
      const owner = resolveOwner(ds, args.owner as string | undefined);
      const c = resolveCampaign(ds, campArg);
      const problems: string[] = [];
      if (args.owner && !owner) problems.push(`unknown owner '${args.owner}'`);
      if (campArg && !c) problems.push(`unknown campaign '${campArg}'`);
      if (!validDate(args.due_date as string)) problems.push("due_date must be YYYY-MM-DD");
      if (problems.length) return { error: problems.join("; ") };
      const payload = {
        title: String(args.title),
        description: (args.description as string) ?? null,
        campaign_id: c?.campaign_id ?? null,
        owner_id: owner?.owner_id ?? c?.owner_id ?? null,
        due_date: (args.due_date as string) ?? null,
        priority: (args.priority as string) ?? "medium",
        rationale: String(args.rationale),
      };
      const d: Draft = {
        draft_id: newDraftId(),
        kind: "create_task",
        summary: `New task: ${payload.title}`,
        details: [
          `Owner ${ds.team.find((t) => t.owner_id === payload.owner_id)?.owner_name ?? "unassigned"}`,
          c ? `Campaign ${c.campaign_name}` : null,
          payload.due_date ? `Due ${payload.due_date}` : null,
          `${payload.priority} priority`,
        ]
          .filter(Boolean)
          .join(" · "),
        payload,
        rationale: payload.rationale,
      };
      drafts.push(d);
      return { draft_created: d, status: "AWAITING_USER_CONFIRMATION — not saved yet. Tell the user to confirm the card." };
    }
    case "propose_task_update": {
      const task = ds.tasks.find((t) => t.id === Number(args.task_id));
      if (!task) return { error: `No task with id ${args.task_id}` };
      const owner = resolveOwner(ds, args.owner as string | undefined);
      if (args.owner && !owner) return { error: `unknown owner '${args.owner}'` };
      if (!validDate(args.due_date as string)) return { error: "due_date must be YYYY-MM-DD" };
      const changes: Record<string, unknown> = {};
      if (args.status) changes.status = args.status;
      if (owner) changes.owner_id = owner.owner_id;
      if (args.due_date) changes.due_date = args.due_date;
      if (args.priority) changes.priority = args.priority;
      if (!Object.keys(changes).length) return { error: "No changes given." };
      const d: Draft = {
        draft_id: newDraftId(),
        kind: "update_task",
        summary: `Update task #${task.id} "${task.title}": ${Object.entries(changes).map(([k, v]) => `${k} → ${v}`).join(", ")}`,
        payload: { task_id: task.id, changes },
        rationale: String(args.rationale),
      };
      drafts.push(d);
      return { draft_created: d, status: "AWAITING_USER_CONFIRMATION — not saved yet." };
    }
    case "propose_campaign_change": {
      const c = resolveCampaign(ds, args.campaign as string);
      if (!c) return { error: `Unknown campaign '${args.campaign}'` };
      const changes: Record<string, unknown> = {};
      if (args.status) changes.status = args.status;
      if (args.budget_inr !== undefined) {
        const b = Math.round(Number(args.budget_inr));
        if (!(b >= 0)) return { error: "budget_inr must be a non-negative number" };
        changes.budget_inr = b;
      }
      if (!Object.keys(changes).length) return { error: "No changes given." };
      const d: Draft = {
        draft_id: newDraftId(),
        kind: "update_campaign",
        summary: `${c.campaign_name}: ${Object.entries(changes).map(([k, v]) => `${k} ${k === "budget_inr" ? `₹${c.budget_inr} → ₹${v}` : `${c.status} → ${v}`}`).join(", ")}`,
        payload: { campaign_id: c.campaign_id, changes },
        rationale: String(args.rationale),
      };
      drafts.push(d);
      return { draft_created: d, status: "AWAITING_USER_CONFIRMATION — not saved yet." };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}
