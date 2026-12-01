import type { TabGroup } from "@/utils/config";

export const GROUPING_STATE_KEY = "groupingState";

export type GroupingState = { windowId?: number; text: string } & (
  | { phase: "running"; progress?: { pct: number; label: string } }
  | { phase: "done"; groups: TabGroup[] }
  | { phase: "failed" }
);

export type GroupingMessage =
  | { type: "gruper:start-grouping"; windowId?: number; additionalPrompt: string }
  | { type: "gruper:get-grouping-state" }
  | { type: "gruper:dismiss-grouping-result"; windowId?: number };
