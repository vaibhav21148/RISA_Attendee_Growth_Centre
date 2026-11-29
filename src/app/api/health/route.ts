import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { DATASET_QUERIES, withTimeout } from "@/lib/dataset";
import { GoogleGenAI } from "@google/genai";
import { listUsableModels } from "@/lib/copilot/agent";
import { toolDeclarations } from "@/lib/copilot/tools";
import { systemPrompt } from "@/lib/copilot/prompt";
import { getDataset } from "@/lib/dataset";

/** Setup diagnostics. Always 200; never returns secret values. */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const deep = req.nextUrl.searchParams.get("deep") === "1";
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

  // ?deep=1: time every dataset query one by one, each with a 15s timeout
  let queries: unknown = undefined;
  if (deep && db.connected) {
    const timings: Record<string, string> = {};
    const tAll = Date.now();
    for (const [name, run] of DATASET_QUERIES) {
      const t0 = Date.now();
      try {
        const rows = await withTimeout(run(), 15000, name);
        timings[name] = `${rows.length} rows in ${Date.now() - t0} ms`;
      } catch (e) {
        timings[name] = `FAILED after ${Date.now() - t0} ms: ${(e as Error).message}`;
        break;
      }
    }
    queries = { total_ms: Date.now() - tAll, timings };
  }

  // ?models=1: which Gemini models this API key can use (best first)
  let gemini: unknown = undefined;
  if (req.nextUrl.searchParams.get("models") === "1" && process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: process.env.GEMINI_API_VERSION || "v1beta" });
      const usable = await withTimeout(listUsableModels(ai), 15000, "Listing Gemini models");
      gemini = { usable_models_best_first: usable.slice(0, 15), will_fall_back_to: usable[0] ?? null };
    } catch (e) {
      gemini = { error: (e as Error).message.slice(0, 300) };
    }
  }

  // ?gemini=1: measure how fast models answer for this key, with a tiny prompt and with the full copilot setup
  let gemini_speed: unknown = undefined;
  if (req.nextUrl.searchParams.get("gemini") === "1" && process.env.GEMINI_API_KEY) {
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: process.env.GEMINI_API_VERSION || "v1beta",
      httpOptions: { retryOptions: { attempts: 1 }, ...(process.env.GEMINI_BASE_URL ? { baseUrl: process.env.GEMINI_BASE_URL } : {}) },
    });
    try {
      const usable = await withTimeout(listUsableModels(ai), 15000, "Listing models");
      const pick = [process.env.GEMINI_MODEL, ...usable].filter((m, i, a): m is string => !!m && a.indexOf(m) === i).slice(0, 3);
      const ds = await getDataset();
      const sys = systemPrompt(ds, ds.event.history_end);
      const time = async (label: string, fn: (signal: AbortSignal) => Promise<unknown>) => {
        const t0 = Date.now();
        try {
          await fn(AbortSignal.timeout(25000));
          return `${label}: ok in ${Date.now() - t0} ms`;
        } catch (e) {
          return `${label}: FAILED after ${Date.now() - t0} ms: ${String((e as Error).message).slice(0, 160)}`;
        }
      };
      gemini_speed = Object.fromEntries(
        await Promise.all(
          pick.map(async (m) => [
            m,
            await Promise.all([
              time("tiny prompt", (signal) => ai.models.generateContent({ model: m, contents: "Reply with OK", config: { abortSignal: signal } })),
              time("full copilot setup", (signal) =>
                ai.models.generateContent({
                  model: m,
                  contents: "Reply with OK. Do not call any tool.",
                  config: { abortSignal: signal, systemInstruction: sys, tools: [{ functionDeclarations: toolDeclarations }] },
                }),
              ),
            ]),
          ]),
        ),
      );
    } catch (e) {
      gemini_speed = { error: (e as Error).message.slice(0, 300) };
    }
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
    dataset_queries: queries,
    gemini,
    gemini_speed,
    data_files: { dir_exists: existsSync(dir), count: files.length, schema_sql: existsSync(path.join(process.cwd(), "db", "schema.sql")) },
  });
}
