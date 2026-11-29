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

const TOOL_LABEL: Record<string, string> = {
  get_overview: "targets and totals",
  get_campaign_performance: "campaign performance",
  get_funnel: "the funnel",
  get_trend: "the trend",
  evaluate_rules: "scale / change / stop rules",
  simulate_budget_shift: "a budget what-if",
  aggregate_records: "raw records",
  calculate: "a calculation",
  get_data_dictionary: "what data exists",
  list_tasks: "tasks",
  get_recent_changes: "recent changes",
  propose_task: "a task draft",
  propose_task_update: "a task change draft",
  propose_campaign_change: "a campaign change draft",
};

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
  const [progress, setProgress] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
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
    setProgress([]);
    const started = Date.now();
    setElapsed(0);
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    const fail = (content: string) => setMsgs((m) => [...m, { role: "assistant", content, error: true }]);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, asOf, sessionId: (sidRef.current ??= sessionId()) }),
      });
      if (!r.ok || !r.body) {
        // validation errors come back as plain JSON
        const body = await r.text();
        let err = `Server error ${r.status}.`;
        try {
          err = JSON.parse(body).error ?? err;
        } catch {
          if (r.status === 504 || /TIMEOUT/i.test(body)) err = "The answer took too long and the server stopped it. Try again or ask a narrower question.";
        }
        fail(err);
        return;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "thinking") setProgress((p) => [...p, ev.step === 0 ? `Reading your question (${ev.model})` : `Reviewing results (${ev.model})`]);
          else if (ev.type === "model_done")
            setProgress((p) => (p.length ? [...p.slice(0, -1), `${p[p.length - 1]} · ${(ev.ms / 1000).toFixed(1)}s`] : p));
          else if (ev.type === "tool") setProgress((p) => [...p, `Looking up ${TOOL_LABEL[ev.name] ?? ev.name}`]);
          else if (ev.type === "notice") setProgress((p) => [...p, ev.text]);
          else if (ev.type === "error") {
            finished = true;
            fail(`${ev.error}${ev.detail ? `\n\n\`${ev.detail}\`` : ""}`);
          } else if (ev.type === "done") {
            finished = true;
            setMsgs((m) => [
              ...m,
              { id: ev.message_id, role: "assistant", content: ev.reply, as_of: ev.as_of, trace: ev.trace, drafts: ev.drafts, draft_status: {} },
            ]);
          }
        }
      }
      if (!finished) fail("The server stopped before the answer was finished (time limit). Try again or ask a narrower question.");
    } catch (e) {
      fail(`Could not reach the server (${(e as Error).message}). Check your connection and resend.`);
    } finally {
      clearInterval(tick);
      setBusy(false);
      setProgress([]);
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
        {busy && (
          <div className="text-[13px] text-ink-faint">
            <div>Working… {elapsed}s</div>
            <ol className="mt-1 space-y-0.5 border-l border-line pl-3 text-[12px]">
              {progress.map((p, k) => (
                <li key={k} className={k === progress.length - 1 ? "text-ink-soft" : ""}>
                  {p}
                </li>
              ))}
            </ol>
          </div>
        )}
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
