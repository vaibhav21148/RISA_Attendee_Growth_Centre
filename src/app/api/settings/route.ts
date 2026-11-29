import type { NextRequest } from "next/server";
import { updateSetting, ValidationError } from "@/lib/mutations";

export async function PATCH(req: NextRequest) {
  const { key, value } = (await req.json()) as { key?: string; value?: number };
  try {
    return Response.json({ ok: true, setting: await updateSetting(String(key), Number(value), "user") });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof ValidationError ? 400 : 500 });
  }
}
