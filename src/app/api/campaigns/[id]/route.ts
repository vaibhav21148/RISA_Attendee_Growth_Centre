import type { NextRequest } from "next/server";
import { updateCampaign, ValidationError } from "@/lib/mutations";

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/campaigns/[id]">) {
  const { id } = await ctx.params;
  try {
    return Response.json({ ok: true, campaign: await updateCampaign(id, await req.json(), "user") });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof ValidationError ? 400 : 500 });
  }
}
