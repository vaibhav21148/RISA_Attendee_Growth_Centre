"use client";
import { useCallback, useEffect, useState } from "react";
import { StatusBoard } from "@/components/StatusBoard";
import { CampaignTable, FlagsPanel, FunnelPanel, WeeklyPanel } from "@/components/Overview";
import { TaskBoard } from "@/components/TaskBoard";
import { Copilot } from "@/components/Copilot";
import type { MetricsPayload } from "@/components/types";

async function fetchMetrics(d: string): Promise<{ data: MetricsPayload } | { error: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const r = await fetch(`/api/metrics?asOf=${d}`, { cache: "no-store", signal: ctrl.signal });
    if (!r.ok) {
      const body = await r.text();
      let msg = `HTTP ${r.status}`;
      try {
        msg = JSON.parse(body).error ?? msg;
      } catch {
        msg = `${msg}: ${body.slice(0, 200)}`;
      }
      throw new Error(msg);
    }
    return { data: await r.json() };
  } catch (e) {
    const msg = (e as Error).name === "AbortError" ? "the server took longer than 30 seconds" : (e as Error).message;
    return { error: `Could not load metrics: ${msg}. Open /api/health to check the setup.` };
  } finally {
    clearTimeout(timer);
  }
}

export default function Home() {
  const [asOf, setAsOf] = useState("2025-04-20");
  const [data, setData] = useState<MetricsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ text: string; n: number } | null>(null);

  const load = useCallback((d: string) => {
    return fetchMetrics(d).then((res) => {
      if ("error" in res) setError(res.error);
      else {
        setData(res.data);
        setError(null);
      }
    });
  }, []);

  useEffect(() => {
    let alive = true;
    fetchMetrics(asOf).then((res) => {
      if (!alive) return;
      if ("error" in res) setError(res.error);
      else {
        setData(res.data);
        setError(null);
      }
    });
    return () => {
      alive = false;
    };
  }, [asOf]);

  const askCopilot = (text: string) => setAsk((a) => ({ text, n: (a?.n ?? 0) + 1 }));
  const changeCampaign = async (id: string, body: Record<string, unknown>) => {
    const r = await fetch(`/api/campaigns/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) setError((await r.json()).error ?? "Could not save the campaign change.");
    load(asOf);
  };

  return (
    <div className="flex h-full flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <StatusBoard data={data} asOf={asOf} onAsOf={setAsOf} />
        <main className="space-y-4 p-4 md:p-6">
          {error && <p className="rounded bg-halt-bg px-3 py-2 text-[13px] text-halt">{error}</p>}
          {!data && !error && <p className="text-[13px] text-ink-faint">Loading metrics…</p>}
          {data && (
            <>
              <div className="grid gap-4 xl:grid-cols-[1.1fr_1fr]">
                <FlagsPanel rules={data.rules} onAsk={askCopilot} />
                <div className="grid gap-4">
                  <FunnelPanel data={data} />
                  <WeeklyPanel data={data} />
                </div>
              </div>
              <CampaignTable data={data} onAsk={askCopilot} onChange={changeCampaign} />
              <TaskBoard data={data} onSaved={() => load(asOf)} />
            </>
          )}
        </main>
      </div>
      <div className="h-[80vh] w-full shrink-0 lg:h-full lg:w-[420px]">
        <Copilot asOf={asOf} ask={ask} onDataChanged={() => load(asOf)} />
      </div>
    </div>
  );
}
