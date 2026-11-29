/**
 * All writes go through here: validate, write in a transaction, log to
 * change_log, bump data_version (so every metric recomputes).
 */
import { sql, bumpDataVersion, logChange } from "./db";

type Actor = "user" | "copilot";
const STATUSES = ["todo", "in_progress", "blocked", "done"];
const PRIORITIES = ["low", "medium", "high"];
const CAMPAIGN_STATUSES = ["planned", "active", "paused", "stopped"];
const isDate = (d: unknown) => d === null || d === undefined || (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));

export class ValidationError extends Error {}

export async function createTask(
  t: {
    title?: string;
    description?: string | null;
    campaign_id?: string | null;
    owner_id?: string | null;
    due_date?: string | null;
    priority?: string;
    status?: string;
    rationale?: string | null;
  },
  actor: Actor,
) {
  if (!t.title?.trim()) throw new ValidationError("Title is required");
  if (t.priority && !PRIORITIES.includes(t.priority)) throw new ValidationError("Bad priority");
  if (t.status && !STATUSES.includes(t.status)) throw new ValidationError("Bad status");
  if (!isDate(t.due_date)) throw new ValidationError("due_date must be YYYY-MM-DD");
  return sql.begin(async (tx) => {
    const [row] = await tx`
      insert into tasks (title, description, campaign_id, owner_id, due_date, priority, status, source, rationale)
      values (${t.title!.trim()}, ${t.description ?? null}, ${t.campaign_id || null}, ${t.owner_id || null},
              ${t.due_date || null}, ${t.priority ?? "medium"}, ${t.status ?? "todo"},
              ${actor === "copilot" ? "copilot" : "manual"}, ${t.rationale ?? null})
      returning id, title`;
    await logChange(tx, actor, "task", String(row.id), "create", { ...t, confirmed_by_user: actor === "copilot" });
    await bumpDataVersion(tx);
    return row;
  });
}

export async function updateTask(id: number, changes: Record<string, unknown>, actor: Actor) {
  const allowed = ["title", "description", "campaign_id", "owner_id", "due_date", "priority", "status"];
  const c = Object.fromEntries(Object.entries(changes).filter(([k]) => allowed.includes(k)));
  if (!Object.keys(c).length) throw new ValidationError("No valid fields to update");
  if (c.status && !STATUSES.includes(c.status as string)) throw new ValidationError("Bad status");
  if (c.priority && !PRIORITIES.includes(c.priority as string)) throw new ValidationError("Bad priority");
  if ("due_date" in c && !isDate(c.due_date)) throw new ValidationError("due_date must be YYYY-MM-DD");
  for (const k of ["campaign_id", "owner_id", "due_date", "description"]) if (c[k] === "") c[k] = null;
  return sql.begin(async (tx) => {
    const [before] = await tx`select * from tasks where id = ${id}`;
    if (!before) throw new ValidationError(`Task ${id} not found`);
    const [row] = await tx`update tasks set ${tx(c as Record<string, string>)}, updated_at = now() where id = ${id} returning id, title`;
    await logChange(tx, actor, "task", String(id), "update", {
      changes: c,
      before: Object.fromEntries(Object.keys(c).map((k) => [k, before[k]])),
    });
    await bumpDataVersion(tx);
    return row;
  });
}

export async function deleteTask(id: number, actor: Actor) {
  return sql.begin(async (tx) => {
    const [row] = await tx`delete from tasks where id = ${id} returning id, title`;
    if (!row) throw new ValidationError(`Task ${id} not found`);
    await logChange(tx, actor, "task", String(id), "delete", { title: row.title });
    await bumpDataVersion(tx);
    return row;
  });
}

export async function updateCampaign(
  campaignId: string,
  changes: { status?: string; budget_inr?: number | null; notes?: string | null },
  actor: Actor,
) {
  const c: Record<string, unknown> = {};
  if (changes.status !== undefined) {
    if (!CAMPAIGN_STATUSES.includes(changes.status)) throw new ValidationError("Bad campaign status");
    c.status = changes.status;
  }
  if (changes.budget_inr !== undefined) {
    if (changes.budget_inr !== null && !(Number(changes.budget_inr) >= 0)) throw new ValidationError("Budget must be ≥ 0");
    c.budget_inr = changes.budget_inr === null ? null : Math.round(Number(changes.budget_inr));
  }
  if (changes.notes !== undefined) c.notes = changes.notes;
  if (!Object.keys(c).length) throw new ValidationError("No changes");
  return sql.begin(async (tx) => {
    const [before] = await tx`select * from campaign_settings where campaign_id = ${campaignId}`;
    if (!before) throw new ValidationError(`Campaign ${campaignId} not found`);
    await tx`update campaign_settings set ${tx(c as Record<string, string>)}, updated_at = now() where campaign_id = ${campaignId}`;
    await logChange(tx, actor, "campaign", campaignId, "update", {
      changes: c,
      before: Object.fromEntries(Object.keys(c).map((k) => [k, before[k]])),
    });
    await bumpDataVersion(tx);
    return { campaign_id: campaignId, ...c };
  });
}

export async function updateSetting(key: string, value: number, actor: Actor) {
  if (!Number.isFinite(value)) throw new ValidationError("Value must be a number");
  return sql.begin(async (tx) => {
    const [before] = await tx`select value from settings where key = ${key}`;
    if (!before) throw new ValidationError(`Unknown setting ${key}`);
    await tx`update settings set value = ${value} where key = ${key}`;
    await logChange(tx, actor, "setting", key, "update", { before: before.value, after: value });
    await bumpDataVersion(tx);
    return { key, value };
  });
}

/** Execute a copilot draft after the user clicked Confirm. */
export async function confirmDraft(draft: { kind: string; payload: Record<string, unknown> }) {
  switch (draft.kind) {
    case "create_task":
      return createTask(draft.payload as Parameters<typeof createTask>[0], "copilot");
    case "update_task":
      return updateTask(Number(draft.payload.task_id), draft.payload.changes as Record<string, unknown>, "copilot");
    case "update_campaign":
      return updateCampaign(String(draft.payload.campaign_id), draft.payload.changes as Record<string, never>, "copilot");
    default:
      throw new ValidationError(`Unknown draft kind ${draft.kind}`);
  }
}
