export const inr = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : `₹${Math.round(x).toLocaleString("en-IN")}`;
export const num = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : Math.round(x).toLocaleString("en-IN");
export const pct = (x: number | null | undefined, d = 1) =>
  x === null || x === undefined ? "—" : `${(x * 100).toFixed(d)}%`;
export const shortDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export type Verdict = "scale" | "keep" | "change" | "stop" | "pause" | "watch" | "no_data";
export const verdictStyle: Record<Verdict, { label: string; cls: string }> = {
  scale: { label: "Scale", cls: "bg-go-bg text-go" },
  keep: { label: "OK", cls: "bg-go-bg text-go" },
  change: { label: "Change", cls: "bg-wait-bg text-wait" },
  watch: { label: "Watch", cls: "bg-wait-bg text-wait" },
  pause: { label: "Pause", cls: "bg-halt-bg text-halt" },
  stop: { label: "Stop", cls: "bg-halt-bg text-halt" },
  no_data: { label: "No data", cls: "bg-none-bg text-none" },
};
