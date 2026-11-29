import type { NextRequest } from "next/server";
import { getDataset } from "@/lib/dataset";
import { computeFunnel, computeSnapshot, computeTrend } from "@/lib/metrics";
import { evaluateRules } from "@/lib/rules";

/** Everything the dashboard needs for one as-of date, from the same engine the copilot uses. */
export async function GET(req: NextRequest) {
  const ds = await getDataset();
  const q = req.nextUrl.searchParams.get("asOf");
  const asOf = q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : ds.event.history_end;
  const snapshot = computeSnapshot(ds, asOf);
  return Response.json({
    as_of: asOf,
    data_version: ds.version,
    event: ds.event,
    snapshot,
    funnel: computeFunnel(ds, asOf),
    rules: evaluateRules(ds, asOf, snapshot),
    trend: {
      registrations: computeTrend(ds, asOf, "registrations", { periods: 10 }),
      spend: computeTrend(ds, asOf, "spend_inr", { periods: 10 }),
    },
    settings: Object.values(ds.settings),
    team: ds.team,
    tasks: ds.tasks,
  });
}
