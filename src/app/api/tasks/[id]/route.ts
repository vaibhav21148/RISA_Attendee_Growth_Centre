import type { NextRequest } from "next/server";
import { deleteTask, updateTask, ValidationError } from "@/lib/mutations";

const fail = (e: unknown) =>
  Response.json({ error: (e as Error).message }, { status: e instanceof ValidationError ? 400 : 500 });

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/tasks/[id]">) {
  const { id } = await ctx.params;
  try {
    return Response.json({ ok: true, task: await updateTask(Number(id), await req.json(), "user") });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/tasks/[id]">) {
  const { id } = await ctx.params;
  try {
    return Response.json({ ok: true, task: await deleteTask(Number(id), "user") });
  } catch (e) {
    return fail(e);
  }
}
