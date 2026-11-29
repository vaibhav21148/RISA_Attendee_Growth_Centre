"use client";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { shortDate } from "./fmt";

interface TraceStep { tool: string; args: Record<string, unknown>; ok: boolean; summary: string; ms: number }
interface Draft { draft_id: string; kind: string; summary: string; details?: string; payload: Record<string, unknown>; rationale: string }
interface Msg {
  id?: number;
  role: "user" | "assistant";
  content: string;
  as_of?: string;
  trace?: TraceStep[];
  drafts?: Draft[];
  draft_status?: Record<string, string> | null;
  error?: boolean;
}

const STARTERS = [
  "Are we on track to hit our targets? If not, why?",
  "Which campaign should we cut, and where should that money go?",
  "Compare College Partnerships and Paid Social on the full funnel",
  "Which college brought us the most attendees?",
];

function sessionId() {
  try {
    // ?chat=<id> opens a specific saved conversation (e.g. a demo shared with reviewers)
    const fromUrl = new URLSearchParams(window.location.search).get("chat");
    if (fromUrl) return fromUrl;
    let id = localStorage.getItem("copilot-session");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("copilot-session", id);
    }
    return id;
  } catch {
    return "default";
  }
}

const KIND_LABEL: Record<string, string> = {
  create_task: "Create task",
  update_task: "Update task",
  update_campaign: "Change campaign",
};

export function Copilot({
  asOf,
  ask,
  onDataChanged,
}: {
  asOf: string;
  ask: { text: string; n: number } | null;
  onDataChanged: () => void;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const sidRef = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = sessionId();
    sidRef.current = id;
    fetch(`/api/chat?sessionId=${id}`)
      .then((r) => r.json())
      .then((j) => setMsgs(j.messages ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [msgs, busy]);

  const lastAsk = useRef(0);
  useEffect(() => {
    if (ask && ask.n !== lastAsk.current) {
      lastAsk.current = ask.n;
      send(ask.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setMsgs((m) => [...m, { role: "user", content: message, as_of: asOf }]);
    setBusy(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, asOf, sessionId: (sidRef.current ??= sessionId()) }),
      });
      const body = await r.text();
      let j: Record<string, unknown>;
      try {
        j = JSON.parse(body);
      } catch {
        j = {
          error:
            r.status === 504 || /TIMEOUT/i.test(body)
              ? "The answer took too long and the server stopped it. Ask a narrower question, or try again."
              : `Server error ${r.status}.`,
          detail: body.slice(0, 200),
        };
      }
      if (!r.ok || j.error) {
        setMsgs((m) => [...m, { role: "assistant", content: `${j.error ?? "Request failed."}${j.detail ? `\n\n\`${j.detail}\`` : ""}`, error: true }]);
      } else {
        setMsgs((m) => [
          ...m,
          {
            id: j.message_id as number,
            role: "assistant",
            content: j.reply as string,
            as_of: j.as_of as string,
            trace: j.trace as TraceStep[],
            drafts: j.drafts as Draft[],
            draft_status: {},
          },
        ]);
      }
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: `Could not reach the server (${(e as Error).message}). Check your connection and resend.`, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  async function decide(msg: Msg, d: Draft, decision: "confirm" | "dismiss") {
    const r = await fetch("/api/actions/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message_id: msg.id, draft_id: d.draft_id, decision }),
    });
    const j = await r.json();
    if (!r.ok) {
      alertInline(msg, d, j.error ?? "Could not save.");
      return;
    }
    setMsgs((all) =>
      all.map((m) => (m === msg ? { ...m, draft_status: { ...(m.draft_status ?? {}), [d.draft_id]: j.decision } } : m)),
    );
    if (j.decision === "confirmed") onDataChanged();
  }
  function alertInline(msg: Msg, d: Draft, text: string) {
    setMsgs((all) => all.map((m) => (m === msg ? { ...m, draft_status: { ...(m.draft_status ?? {}), [d.draft_id]: `error: ${text}` } } : m)));
  }

  async function clear() {
    if (sidRef.current) await fetch(`/api/chat?sessionId=${sidRef.current}`, { method: "DELETE" });
    setMsgs([]);
  }

  return (
    <aside className="flex h-full flex-col border-l border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[15px] font-semibold">Growth copilot</h2>
          <p className="text-[12px] text-ink-faint">Answers from live campaign data as of {shortDate(asOf)}</p>
        </div>
        {msgs.length > 0 && (
          <button onClick={clear} className="text-[12px] text-ink-faint hover:text-ink">
            Clear chat
          </button>
        )}
      </div>

      <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        {msgs.length === 0 && (
          <div className="text-[13px] text-ink-soft">
            <p className="mb-3">
              Ask about performance, bottlenecks or what to do next. Every number comes from the data on screen, and anything the data can&apos;t show is
              flagged as such.
            </p>
            <div className="space-y-1.5">
              {STARTERS.map((s) => (
                <button key={s} onClick={() => send(s)} className="block w-full rounded border border-line px-3 py-2 text-left hover:bg-well">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {msgs.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-8 rounded-md bg-board px-3 py-2 text-[13px] text-white">
              {m.content}
            </div>
          ) : (
            <div key={i} className="text-[13px] leading-relaxed">
              <div className={`md ${m.error ? "rounded bg-halt-bg px-3 py-2 text-halt" : ""}`}>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
              </div>

              {m.drafts?.map((d) => {
                const st = m.draft_status?.[d.draft_id];
                return (
                  <div key={d.draft_id} className="mt-2 rounded-md border-2 border-amber bg-[#fffaf0] p-3">
                    <div className="text-[12px] font-semibold text-wait">{KIND_LABEL[d.kind] ?? d.kind} · needs your confirmation</div>
                    <div className="mt-1 font-semibold">{d.summary}</div>
                    {d.details && <div className="mt-1 text-[12px] text-ink-soft">{d.details}</div>}
                    <div className="mt-1 text-[12px] text-ink-soft">Why: {d.rationale}</div>
                    {!st && (
                      <div className="mt-2 flex gap-2">
                        <button onClick={() => decide(m, d, "confirm")} className="rounded bg-ink px-3 py-1 text-[12px] font-medium text-white">
                          Confirm and save
                        </button>
                        <button onClick={() => decide(m, d, "dismiss")} className="rounded border border-line px-3 py-1 text-[12px]">
                          Dismiss
                        </button>
                      </div>
                    )}
                    {st === "confirmed" && <div className="mt-2 text-[12px] font-semibold text-go">Saved. The board and metrics are updated.</div>}
                    {st === "dismissed" && <div className="mt-2 text-[12px] text-ink-faint">Dismissed. Nothing was saved.</div>}
                    {st?.startsWith("error") && <div className="mt-2 text-[12px] text-halt">{st.slice(7)}</div>}
                  </div>
                );
              })}

              {m.trace && m.trace.length > 0 && (
                <details className="mt-1.5 text-[12px] text-ink-faint">
                  <summary className="cursor-pointer select-none">
                    Show work: {m.trace.length} data {m.trace.length === 1 ? "lookup" : "lookups"}
                    {m.as_of ? ` as of ${shortDate(m.as_of)}` : ""}
                  </summary>
                  <ol className="mt-1 space-y-1 border-l border-line pl-3">
                    {m.trace.map((t, k) => (
                      <li key={k}>
                        <span className={t.ok ? "text-ink-soft" : "text-halt"}>{t.tool}</span>
                        <span className="text-ink-faint"> {JSON.stringify(t.args)}</span>
                        <div className="break-all text-[11px]">{t.summary}</div>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>
          ),
        )}
        {busy && <div className="text-[13px] text-ink-faint">Checking the data…</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="border-t border-line p-3"
      >
        <label htmlFor="ask" className="sr-only">
          Ask the copilot
        </label>
        <textarea
          id="ask"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder="Ask about campaigns, targets, tasks…"
          className="w-full resize-none rounded border border-line px-3 py-2 text-[13px]"
        />
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-faint">
          <span>Enter to send · Shift+Enter for a new line</span>
          <button disabled={busy || !input.trim()} className="rounded bg-ink px-3 py-1 text-[12px] font-medium text-white disabled:opacity-40">
            Send
          </button>
        </div>
      </form>
    </aside>
  );
}
