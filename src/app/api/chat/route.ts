import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { getDataset } from "@/lib/dataset";
import { geminiModel, OutOfTimeError, runCopilot, type ChatMessage } from "@/lib/copilot/agent";

export const maxDuration = 60; // Vercel Hobby limit; the copilot itself stops at 50s

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId");
  if (!sessionId) return Response.json({ messages: [] });
  const rows = await sql`
    select id, role, content, as_of::text, trace, drafts, draft_status, created_at
    from chat_messages where session_id = ${sessionId} order by id`;
  return Response.json({ messages: rows });
}

export async function DELETE(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId");
  if (sessionId) await sql`delete from chat_messages where session_id = ${sessionId}`;
  return Response.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { message?: string; asOf?: string; sessionId?: string; history?: ChatMessage[] };
  const message = (body.message ?? "").trim();
  if (!message) return Response.json({ error: "Empty message" }, { status: 400 });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return Response.json({ error: "GEMINI_API_KEY is not set on the server." }, { status: 500 });

  const ds = await getDataset();
  const asOf = body.asOf && /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : ds.event.history_end;
  const sessionId = body.sessionId ?? "default";

  // history comes from the database (persistent), falling back to what the client sent
  const past = await sql<ChatMessage[]>`
    select role, content from chat_messages where session_id = ${sessionId} order by id desc limit 12`;
  const history = past.length ? [...past].reverse() : (body.history ?? []);

  // Stream newline-delimited JSON: progress events while working, then "done" (or "error").
  const encoder = new TextEncoder();
  const preferred = process.env.GEMINI_MODEL || "gemini-flash-latest";
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        const model = geminiModel(key, preferred);
        const out = await runCopilot({ model, ds, asOf, history, message, onEvent: send });
        await sql`insert into chat_messages (session_id, role, content, as_of) values (${sessionId}, 'user', ${message}, ${asOf})`;
        const [saved] = await sql`
          insert into chat_messages (session_id, role, content, as_of, trace, drafts)
          values (${sessionId}, 'assistant', ${out.reply}, ${asOf}, ${sql.json(out.trace as never)}, ${sql.json(out.drafts as never)})
          returning id`;
        console.log(`copilot ok: ${out.model}, ${out.total_ms} ms, model calls ${JSON.stringify(out.model_calls)}`);
        send({ type: "done", ...out, message_id: saved.id });
      } catch (e) {
        if (e instanceof OutOfTimeError) {
          send({
            type: "error",
            error: "Gemini was too slow to finish this answer within the 50-second limit (it is overloaded right now). Try again in a minute, or ask a narrower question.",
          });
          return; // the finally block closes the stream
        }
        const err = e as { status?: number; message?: string };
        const msg = String(err.message ?? e);
        const busy = [500, 502, 503, 504].includes(err.status ?? 0) || /UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|timed? ?out|timeout|abort|INTERNAL/i.test(msg);
        const hint =
          err.status === 429 || /RESOURCE_EXHAUSTED/.test(msg)
            ? "Gemini free-tier rate limit reached. Wait a minute and retry."
            : busy
              ? "Gemini is overloaded or too slow right now (Google-side, temporary). The copilot tried several models. Wait a minute and resend."
              : err.status === 404 || /NOT_FOUND|not found/i.test(msg)
                ? "No usable Gemini model was found for this API key. Open /api/health?models=1 to see the models it can use, then set GEMINI_MODEL to one of them."
                : "The AI service returned an error.";
        console.error("chat error", msg);
        send({ type: "error", error: hint, detail: msg.slice(0, 500) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
