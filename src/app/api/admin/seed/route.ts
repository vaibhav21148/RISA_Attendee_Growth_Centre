import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { seedDatabase } from "@/lib/seedCore";

export const maxDuration = 60;

/**
 * Creates the schema and loads the ORIGINAL RISA dataset, wiping all edits,
 * tasks and chats. Protected by ADMIN_TOKEN (send it as x-admin-token).
 * Used for first-time setup on a hosted database and to reset after testing.
 */
export async function POST(req: NextRequest) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return Response.json({ error: "ADMIN_TOKEN is not set on the server." }, { status: 500 });
  if (req.headers.get("x-admin-token") !== token) return Response.json({ error: "Wrong admin token." }, { status: 401 });
  const log: string[] = [];
  try {
    const quality = await seedDatabase(sql, process.cwd(), (m) => log.push(m));
    return Response.json({ ok: true, log, quality });
  } catch (e) {
    return Response.json({ error: (e as Error).message, log }, { status: 500 });
  }
}
