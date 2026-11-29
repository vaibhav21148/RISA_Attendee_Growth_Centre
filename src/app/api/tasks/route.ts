import type { NextRequest } from "next/server";
import { getDataset } from "@/lib/dataset";
import { createTask, ValidationError } from "@/lib/mutations";

export async function GET() {
  const ds = await getDataset();
  return Response.json({ tasks: ds.tasks, team: ds.team, data_version: ds.version });
}

export async function POST(req: NextRequest) {
  try {
    const row = await createTask(await req.json(), "user");
    return Response.json({ ok: true, task: row });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof ValidationError ? 400 : 500 });
  }
}
