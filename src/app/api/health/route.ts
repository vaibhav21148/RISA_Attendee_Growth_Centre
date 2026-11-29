import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { sql } from "@/lib/db";

/** Setup diagnostics. Always 200; never returns secret values. */
export async function GET() {
  const url = process.env.DATABASE_URL ?? "";
  let host: string | null = null;
  let port: string | null = null;
  let urlProblem: string | null = null;
  try {
    const u = new URL(url);
    host = u.hostname;
    port = u.port;
    if (/[[\]]/.test(url)) urlProblem = "contains [ or ] (placeholder not replaced?)";
  } catch {
    urlProblem = url ? "DATABASE_URL is not a valid URL (an unencoded @ # / ? in the password breaks it)" : "DATABASE_URL is missing";
  }

  const db: Record<string, unknown> = { host, port, url_problem: urlProblem };
  try {
    const [r] = await sql`select current_user as user, now() as now`;
    db.connected = true;
    db.user = r.user;
    try {
      const v = await sql`select value from meta where key = 'data_version'`;
      db.seeded = v.length > 0;
      db.data_version = v[0]?.value ?? null;
      const [c] = await sql`select (select count(*) from people)::int as people, (select count(*) from checkins)::int as checkins`;
      db.row_counts = c;
    } catch (e) {
      db.seeded = false;
      db.seed_check_error = (e as Error).message;
    }
  } catch (e) {
    db.connected = false;
    db.error = (e as Error).message;
  }

  const dir = path.join(process.cwd(), "data", "raw");
  const files = existsSync(dir) ? readdirSync(dir) : [];
  return Response.json({
    env: {
      DATABASE_URL: !!process.env.DATABASE_URL,
      GEMINI_API_KEY: !!process.env.GEMINI_API_KEY,
      ADMIN_TOKEN: !!process.env.ADMIN_TOKEN,
      GEMINI_MODEL: process.env.GEMINI_MODEL || "gemini-flash-latest (default)",
      VERCEL_REGION: process.env.VERCEL_REGION ?? null,
    },
    database: db,
    data_files: { dir_exists: existsSync(dir), count: files.length, schema_sql: existsSync(path.join(process.cwd(), "db", "schema.sql")) },
  });
}
