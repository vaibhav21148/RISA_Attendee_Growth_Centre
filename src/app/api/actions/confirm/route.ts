import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { confirmDraft, ValidationError } from "@/lib/mutations";

/** The user confirmed (or dismissed) a copilot draft card. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    message_id?: number;
    draft_id?: string;
    decision?: "confirm" | "dismiss";
  };
  if (!body.message_id || !body.draft_id) return Response.json({ error: "message_id and draft_id required" }, { status: 400 });

  // The draft is read back from the stored assistant message, not trusted from the client.
  const [msg] = await sql`select drafts, draft_status from chat_messages where id = ${body.message_id}`;
  const draft = ((msg?.drafts ?? []) as { draft_id: string; kind: string; payload: Record<string, unknown> }[]).find(
    (d) => d.draft_id === body.draft_id,
  );
  if (!draft) return Response.json({ error: "Draft not found" }, { status: 404 });
  const status = (msg.draft_status ?? {}) as Record<string, string>;
  if (status[draft.draft_id]) return Response.json({ error: `Draft already ${status[draft.draft_id]}` }, { status: 409 });

  try {
    let result: unknown = null;
    if (body.decision !== "dismiss") result = await confirmDraft(draft);
    const decision = body.decision === "dismiss" ? "dismissed" : "confirmed";
    await sql`
      update chat_messages
      set draft_status = coalesce(draft_status, '{}'::jsonb) || ${sql.json({ [draft.draft_id]: decision })}
      where id = ${body.message_id}`;
    return Response.json({ ok: true, decision, result });
  } catch (e) {
    const code = e instanceof ValidationError ? 400 : 500;
    return Response.json({ error: (e as Error).message }, { status: code });
  }
}
