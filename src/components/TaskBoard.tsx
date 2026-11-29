"use client";
import { useState } from "react";
import { Panel } from "./Overview";
import { shortDate } from "./fmt";
import type { MetricsPayload, Task } from "./types";

const COLS: { key: Task["status"]; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
];

export function TaskBoard({ data, onSaved }: { data: MetricsPayload; onSaved: () => void }) {
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const camps = data.snapshot.campaigns;
  const owner = (id: string | null) => data.team.find((t) => t.owner_id === id)?.owner_name ?? "Unassigned";
  const camp = (id: string | null) => camps.find((c) => c.campaign_id === id)?.campaign_name;

  async function call(url: string, method: string, body?: unknown) {
    setErr(null);
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (!r.ok) {
      setErr(j.error ?? "Could not save the change.");
      return false;
    }
    onSaved();
    return true;
  }

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await call("/api/tasks", "POST", Object.fromEntries(f.entries()));
    if (ok) setAdding(false);
  }

  return (
    <Panel
      title="Tasks"
      note="Owners, deadlines and actions. Copilot tasks are saved only after you confirm them."
      action={
        <button onClick={() => setAdding((x) => !x)} className="rounded bg-ink px-2.5 py-1 text-[12px] font-medium text-white">
          {adding ? "Cancel" : "Add task"}
        </button>
      }
    >
      {err && <p className="mb-3 rounded bg-halt-bg px-3 py-2 text-[13px] text-halt">{err}</p>}
      {adding && (
        <form onSubmit={create} className="mb-4 grid gap-2 rounded border border-line bg-well p-3 text-[13px] md:grid-cols-6">
          <input name="title" required placeholder="What needs to happen" className="rounded border border-line px-2 py-1 md:col-span-3" />
          <select name="owner_id" className="rounded border border-line px-2 py-1">
            {data.team.map((t) => (
              <option key={t.owner_id} value={t.owner_id}>{t.owner_name}</option>
            ))}
          </select>
          <select name="campaign_id" className="rounded border border-line px-2 py-1">
            <option value="">No campaign</option>
            {camps.map((c) => (
              <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>
            ))}
          </select>
          <input name="due_date" type="date" className="rounded border border-line px-2 py-1" />
          <select name="priority" defaultValue="medium" className="rounded border border-line px-2 py-1">
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <input name="description" placeholder="Details (optional)" className="rounded border border-line px-2 py-1 md:col-span-4" />
          <button className="rounded bg-ink px-3 py-1 font-medium text-white">Save task</button>
        </form>
      )}
      <div className="grid gap-3 md:grid-cols-4">
        {COLS.map((col) => {
          const items = data.tasks.filter((t) => t.status === col.key);
          return (
            <div key={col.key} className="rounded bg-well p-2">
              <div className="mb-2 flex justify-between px-1 text-[12px] font-semibold text-ink-soft">
                <span>{col.label}</span>
                <span className="tabular">{items.length}</span>
              </div>
              <ul className="space-y-2">
                {items.length === 0 && <li className="px-1 text-[12px] text-ink-faint">Nothing here.</li>}
                {items.map((t) => {
                  const overdue = t.status !== "done" && t.due_date && t.due_date < data.as_of;
                  return (
                    <li key={t.id} className="rounded border border-line bg-surface p-2 text-[13px]">
                      <div className="flex items-start justify-between gap-2">
                        <b className="leading-snug">{t.title}</b>
                        {t.source === "copilot" && <span className="shrink-0 rounded bg-board px-1.5 py-0.5 text-[10px] text-amber">Copilot</span>}
                      </div>
                      <div className="mt-1 text-[12px] text-ink-soft">
                        {owner(t.owner_id)}
                        {camp(t.campaign_id) ? ` · ${camp(t.campaign_id)}` : ""}
                        {t.priority === "high" ? " · high priority" : ""}
                      </div>
                      {t.due_date && (
                        <div className={`text-[12px] ${overdue ? "font-semibold text-halt" : "text-ink-faint"}`}>
                          Due {shortDate(t.due_date)}
                          {overdue ? " · overdue" : ""}
                        </div>
                      )}
                      {t.rationale && (
                        <details className="mt-1 text-[12px] text-ink-soft">
                          <summary className="cursor-pointer text-ink-faint">Evidence</summary>
                          {t.rationale}
                        </details>
                      )}
                      <div className="mt-2 flex items-center gap-2">
                        <select
                          aria-label="Move task"
                          value={t.status}
                          onChange={(e) => call(`/api/tasks/${t.id}`, "PATCH", { status: e.target.value })}
                          className="rounded border border-line px-1 py-0.5 text-[12px]"
                        >
                          {COLS.map((c) => (
                            <option key={c.key} value={c.key}>{c.label}</option>
                          ))}
                        </select>
                        <input
                          type="date"
                          aria-label="Due date"
                          defaultValue={t.due_date ?? ""}
                          key={`${t.id}-${t.due_date}`}
                          onBlur={(e) => e.target.value !== (t.due_date ?? "") && call(`/api/tasks/${t.id}`, "PATCH", { due_date: e.target.value })}
                          className="rounded border border-line px-1 py-0.5 text-[12px]"
                        />
                        <button onClick={() => call(`/api/tasks/${t.id}`, "DELETE")} className="ml-auto text-[12px] text-ink-faint hover:text-halt">
                          Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
