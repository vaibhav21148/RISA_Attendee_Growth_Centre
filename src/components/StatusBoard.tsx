"use client";
import { inr, num, shortDate } from "./fmt";
import type { MetricsPayload } from "./types";

const PRESETS = [
  { day: "2025-02-15", label: "15 Feb" },
  { day: "2025-03-15", label: "15 Mar · targets revised" },
  { day: "2025-04-05", label: "5 Apr · T-7" },
  { day: "2025-04-20", label: "20 Apr · final" },
];

function Cell({ label, value, goal, sub, tone }: { label: string; value: string; goal?: string; sub?: string; tone?: "warn" | "ok" }) {
  return (
    <div className="min-w-0 border-l border-board-line pl-4 first:border-l-0 first:pl-0">
      <div className="text-[12px] text-amber-dim">{label}</div>
      <div className="font-board text-[30px] leading-none font-bold text-amber tabular mt-1.5 whitespace-nowrap">
        {value}
        {goal && <span className="text-[17px] font-medium text-amber-dim"> / {goal}</span>}
      </div>
      {sub && (
        <div className={`text-[12px] mt-1.5 ${tone === "warn" ? "text-[#ff8a7a]" : tone === "ok" ? "text-[#7fd1a6]" : "text-[#9aa0aa]"}`}>{sub}</div>
      )}
    </div>
  );
}

export function StatusBoard({
  data,
  asOf,
  onAsOf,
}: {
  data: MetricsPayload | null;
  asOf: string;
  onAsOf: (d: string) => void;
}) {
  const s = data?.snapshot;
  const vt = s?.vs_target;
  const countdown = !s
    ? ""
    : s.days_to_event > 0
      ? `${s.days_to_event} days to the fest`
      : s.phase === "event_days"
        ? "Fest is on"
        : `Fest ended ${shortDate(s.event.end_day)}`;
  const pacing = s?.pacing;
  return (
    <header className="bg-board text-white">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-4">
        <div>
          <h1 className="font-board text-[22px] font-bold tracking-wide text-amber">CampusFest Growth Center</h1>
          <p className="text-[13px] text-[#9aa0aa]">
            Attendee growth · Mumbai · {s ? `${s.event.name}, ${shortDate(s.event.start_day)}–${shortDate(s.event.end_day)}` : "loading"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <label htmlFor="asof" className="text-[#9aa0aa]">
            Viewing as of
          </label>
          <input
            id="asof"
            type="date"
            value={asOf}
            min={data?.event.history_start ?? "2025-01-15"}
            max={data?.event.history_end ?? "2025-04-20"}
            onChange={(e) => e.target.value && onAsOf(e.target.value)}
            className="rounded border border-board-line bg-[#20232a] px-2 py-1 text-amber tabular [color-scheme:dark]"
          />
          {PRESETS.map((p) => (
            <button
              key={p.day}
              onClick={() => onAsOf(p.day)}
              className={`rounded px-2 py-1 ${asOf === p.day ? "bg-amber text-board" : "text-[#c8ccd3] hover:bg-[#262a31]"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-y-4 px-6 pb-5 pt-5 md:grid-cols-3 xl:grid-cols-6">
        <Cell label="Countdown" value={s ? (s.days_to_event > 0 ? `T-${s.days_to_event}` : s.phase === "event_days" ? "LIVE" : "Done") : "…"} sub={countdown} />
        <Cell
          label="Verified attendees"
          value={num(vt?.verified_attendees.actual)}
          goal={num(vt?.verified_attendees.goal)}
          sub={s?.totals.peak_day ? `Peak day ${Math.round(s.totals.peak_day.utilisation * 100)}% of venue` : "Counted from fest day"}
        />
        <Cell
          label="Registered people"
          value={num(vt?.registered_people.actual)}
          goal={num(vt?.registered_people.goal)}
          sub={pacing?.projected_registrations_at_event ? `On course for ${num(pacing.projected_registrations_at_event)}` : undefined}
        />
        <Cell label="Identified people" value={num(vt?.identified_people.actual)} goal={num(vt?.identified_people.goal)} />
        <Cell
          label="Spend"
          value={inr(vt?.spend_vs_budget.actual)}
          goal={vt?.spend_vs_budget.goal ? `${Math.round(vt.spend_vs_budget.goal / 1000)}k` : undefined}
          sub={s?.totals.cost_per_attendee ? `${inr(s.totals.cost_per_attendee)} per attendee` : s?.totals.cost_per_registration ? `${inr(s.totals.cost_per_registration)} per registration` : undefined}
        />
        <Cell
          label="Pacing"
          value={pacing?.pace_ratio != null ? `${pacing.pace_ratio}×` : "—"}
          sub={
            !pacing
              ? undefined
              : pacing.status === "behind"
              ? `Behind: ${pacing.daily_run_rate}/day vs ${pacing.required_daily_rate} needed`
              : pacing.status === "n/a"
                ? "Actuals from here on"
                : `${pacing.status === "ahead" ? "Ahead" : "On track"}: ${pacing.daily_run_rate}/day`
          }
          tone={pacing?.status === "behind" ? "warn" : pacing?.status === "n/a" ? undefined : "ok"}
        />
      </div>
      {s?.target && (
        <div className="border-t border-board-line px-6 py-1.5 text-[12px] text-[#8b919b]">
          Targets: {s.target.target_version}, in force from {shortDate(s.target.effective_day)}. Data version {data?.data_version}.
        </div>
      )}
    </header>
  );
}
