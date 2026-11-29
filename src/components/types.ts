import type { Snapshot } from "@/lib/metrics";
import type { RuleResult } from "@/lib/rules";
import type { Setting, Task, TeamMember } from "@/lib/dataset";

export interface Funnel {
  scope: string;
  stages: { stage: string; count: number; kind: string; conversion_from_previous: number | null }[];
  walk_in_attendees_not_in_funnel: number;
  total_verified_attendees: number;
}
export interface Trend {
  buckets: { from: string; to: string; value: number }[];
}
export interface MetricsPayload {
  as_of: string;
  data_version: string;
  event: { event_name: string; history_start: string; history_end: string; event_start_day: string; event_end_day: string };
  snapshot: Snapshot;
  funnel: Funnel;
  rules: RuleResult[];
  trend: { registrations: Trend; spend: Trend };
  settings: Setting[];
  team: TeamMember[];
  tasks: Task[];
}
export type { Snapshot, RuleResult, Task, TeamMember };
