"use client";
import { inr, num, pct, shortDate, verdictStyle, type Verdict } from "./fmt";
import type { MetricsPayload, RuleResult } from "./types";

const STAGE_LABEL: Record<string, string> = {
  impressions: "Impressions",
  clicks: "Clicks",
  landing_sessions: "Landing sessions",
  form_starts: "Form starts",
  identified_people: "Identified people",
  registered_people: "Registered people",
  attended_registrants: "Registrants who attended",
};

export function Panel({ title, note, children, action }: { title: string; note?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-md border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-2.5">
        <div>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {note && <p className="text-[12px] text-ink-faint">{note}</p>}
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Chip({ v }: { v: Verdict }) {
  const s = verdictStyle[v];
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${s.cls}`}>{s.label}</span>;
}

export function FunnelPanel({ data }: { data: MetricsPayload }) {
  const stages = data.funnel.stages.slice(4); // person-level stages
  const max = Math.max(...stages.map((s) => s.count), 1);
  const anon = data.funnel.stages.slice(0, 4);
  return (
    <Panel title="Funnel" note="People-level stages. Platform counts above them are anonymous events.">
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-soft tabular">
        {anon.map((s) => (
          <span key={s.stage}>
            {STAGE_LABEL[s.stage]} <b className="text-ink">{num(s.count)}</b>
          </span>
        ))}
      </div>
      <ol className="space-y-2.5">
        {stages.map((s) => (
          <li key={s.stage}>
            <div className="flex justify-between text-[13px]">
              <span>{STAGE_LABEL[s.stage]}</span>
              <span className="tabular">
                <b>{num(s.count)}</b>
                {s.conversion_from_previous !== null && <span className="ml-2 text-ink-faint">{pct(s.conversion_from_previous)} of previous</span>}
              </span>
            </div>
            <div className="mt-1 h-2.5 rounded-sm bg-well">
              <div className="h-2.5 rounded-sm bg-ink" style={{ width: `${(s.count / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12px] text-ink-soft">
        Plus {num(data.funnel.walk_in_attendees_not_in_funnel)} walk-ins with no registration. Total verified attendees:{" "}
        <b>{num(data.funnel.total_verified_attendees)}</b>.
      </p>
    </Panel>
  );
}

export function WeeklyPanel({ data }: { data: MetricsPayload }) {
  const b = data.trend.registrations.buckets;
  const max = Math.max(...b.map((x) => x.value), 1);
  const H = 120;
  return (
    <Panel title="Registrations per week" note={`7-day blocks ending ${shortDate(data.as_of)}`}>
      <svg viewBox={`0 0 ${b.length * 40} ${H + 34}`} className="w-full" role="img" aria-label="Weekly registrations">
        {b.map((x, i) => {
          const h = (x.value / max) * H;
          return (
            <g key={x.to}>
              <rect x={i * 40 + 6} y={H - h + 14} width={28} height={h} rx={2} fill={i === b.length - 1 ? "#f2b33d" : "#1a1d24"} />
              <text x={i * 40 + 20} y={H - h + 10} textAnchor="middle" fontSize="10" fill="#4a505c">
                {x.value}
              </text>
              <text x={i * 40 + 20} y={H + 28} textAnchor="middle" fontSize="9" fill="#8a909c">
                {shortDate(x.to)}
              </text>
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

function fmtRule(r: RuleResult) {
  if (typeof r.value !== "number") return r.value ?? "—";
  if (r.metric.includes("cost")) return inr(r.value);
  if (r.metric.startsWith("pace_ratio") || r.metric.includes("per rep")) return `${r.value}`;
  return pct(r.value);
}

export function FlagsPanel({ rules, onAsk }: { rules: RuleResult[]; onAsk: (q: string) => void }) {
  const flagged = rules.filter((r) => r.verdict !== "keep");
  const order: Verdict[] = ["pause", "stop", "change", "watch", "scale", "no_data"];
  flagged.sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict));
  return (
    <Panel title="Rules that need a decision" note="Slide 3 thresholds, evaluated on this date">
      {flagged.length === 0 && <p className="text-[13px] text-ink-soft">Every rule is inside its thresholds.</p>}
      <ul className="-mr-2 max-h-[620px] divide-y divide-line overflow-y-auto pr-2">
        {flagged.map((r) => (
          <li key={r.rule_id} className="flex items-start gap-3 py-2">
            <Chip v={r.verdict} />
            <div className="min-w-0 flex-1 text-[13px]">
              <div>
                <b>{r.applies_to}</b> <span className="text-ink-soft">· {r.bet}</span>
              </div>
              <div className="text-ink-soft">
                {r.metric}: <b className="text-ink tabular">{fmtRule(r)}</b> · {r.thresholds}
              </div>
              <div className="text-[12px] text-ink-faint">
                {r.measured !== "actual" && <span className="mr-1 font-medium">{r.measured === "not_measurable" ? "Not measurable:" : `${r.measured[0].toUpperCase()}${r.measured.slice(1)}:`}</span>}
                {r.missing_data && r.verdict === "no_data" ? r.missing_data : r.evidence}
              </div>
            </div>
            <button
              onClick={() => onAsk(`Explain the "${r.metric}" flag on ${r.applies_to} (${r.bet}) and what we should do about it.`)}
              className="shrink-0 rounded border border-line px-2 py-1 text-[12px] hover:bg-well"
            >
              Ask copilot
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CampaignTable({
  data,
  onAsk,
  onChange,
}: {
  data: MetricsPayload;
  onAsk: (q: string) => void;
  onChange: (id: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const s = data.snapshot;
  const post = s.phase === "event_days" || s.phase === "post_event";
  const worst = (id: string): Verdict => {
    const rs = data.rules.filter((r) => r.rule_id.endsWith(`_${id}`) && r.bet === "Guardrail");
    if (rs.some((r) => r.verdict === "pause")) return "pause";
    if (rs.some((r) => r.verdict === "watch")) return "watch";
    return "keep";
  };
  const rows = [...s.campaigns].sort((a, b) => b.registered_people - a.registered_people);
  return (
    <Panel
      title="Campaigns"
      note={post ? "Show rate and cost per attendee are actuals" : "Before the fest: cost per attendee is projected with the planning show rate"}
    >
      <div className="-mx-4 overflow-x-auto">
        <table className="w-full min-w-[900px] text-[13px] tabular">
          <thead className="text-left text-[12px] text-ink-faint">
            <tr className="border-b border-line">
              <th className="px-4 py-1.5 font-medium">Campaign</th>
              <th className="py-1.5 font-medium">Status</th>
              <th className="py-1.5 text-right font-medium">Budget</th>
              <th className="py-1.5 text-right font-medium">Spend</th>
              <th className="py-1.5 text-right font-medium">Registered</th>
              <th className="py-1.5 text-right font-medium">Last 7 days</th>
              <th className="py-1.5 text-right font-medium">{post ? "Attended" : "Cancelled"}</th>
              <th className="py-1.5 text-right font-medium">{post ? "Show rate" : "Reg. rate"}</th>
              <th className="py-1.5 text-right font-medium">₹ / attendee</th>
              <th className="py-1.5 text-right font-medium">Opt-out</th>
              <th className="px-4 py-1.5 font-medium">Guardrails</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const d7 = c.registrations_last_7d - c.registrations_prev_7d;
              const cpa = post ? c.cost_per_attendee : c.projected_cost_per_attendee;
              return (
                <tr key={c.campaign_id} className="border-b border-line last:border-0 hover:bg-well/60">
                  <td className="px-4 py-2">
                    <button className="text-left hover:underline" onClick={() => onAsk(`How is ${c.campaign_name} performing and what is driving it?`)}>
                      <b>{c.campaign_name}</b>
                    </button>
                    <div className="text-[12px] text-ink-faint">{c.owner_name}</div>
                  </td>
                  <td>
                    <select
                      aria-label={`Status of ${c.campaign_name}`}
                      value={c.status}
                      onChange={(e) => onChange(c.campaign_id, { status: e.target.value })}
                      className="rounded border border-line bg-surface px-1 py-0.5 text-[12px]"
                    >
                      {["planned", "active", "paused", "stopped"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </td>
                  <td className="text-right">
                    <input
                      aria-label={`Budget for ${c.campaign_name}`}
                      key={`${c.campaign_id}-${c.budget_inr}`}
                      defaultValue={c.budget_inr === null ? "" : inr(c.budget_inr)}
                      onBlur={(e) => {
                        const v = e.target.value.replace(/[^\d]/g, "");
                        if (v && Number(v) !== c.budget_inr) onChange(c.campaign_id, { budget_inr: Number(v) });
                      }}
                      className="w-24 rounded border border-transparent px-1 text-right hover:border-line focus:border-line"
                    />
                    <div className="text-[11px] text-ink-faint">{c.budget_used_pct !== null ? `${pct(c.budget_used_pct, 0)} used` : ""}</div>
                  </td>
                  <td className="text-right">{inr(c.spend_inr)}</td>
                  <td className="text-right">{num(c.registered_people)}</td>
                  <td className="text-right">
                    {c.registrations_last_7d}
                    <span className={`ml-1 text-[11px] ${d7 < 0 ? "text-halt" : "text-go"}`}>
                      {d7 >= 0 ? "+" : ""}
                      {d7}
                    </span>
                  </td>
                  <td className="text-right">{post ? num(c.attendees) : num(c.status_counts.cancelled ?? 0)}</td>
                  <td className="text-right">{post ? pct(c.show_rate) : pct(c.registration_rate)}</td>
                  <td className={`text-right ${cpa !== null && cpa > 200 ? "font-semibold text-halt" : ""}`}>
                    {inr(cpa)}
                    {!post && cpa !== null && <span className="text-[11px] text-ink-faint"> est.</span>}
                  </td>
                  <td className={`text-right ${c.opt_out_rate !== null && c.opt_out_rate > 0.05 ? "font-semibold text-halt" : ""}`}>{pct(c.opt_out_rate)}</td>
                  <td className="px-4">
                    <Chip v={worst(c.campaign_id)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {s.walk_ins.attendees > 0 && <p className="mt-2 text-[12px] text-ink-faint">{num(s.walk_ins.attendees)} walk-in attendees have no campaign and are not in this table.</p>}
    </Panel>
  );
}
