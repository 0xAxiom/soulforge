/**
 * Tool-Call Accuracy Scorer
 *
 * Evaluates whether an agent's actual tool invocations comply with the policy
 * declared in a golden case's `allowed_tools` list.
 *
 * Two axes:
 *   - discipline: every call is to an authorized tool (hard policy check)
 *   - efficiency: no single tool is called an excessive number of times
 *
 * Standalone — no model or API required. Callers supply the list of tool names
 * actually invoked (typically extracted from an agent trace).
 *
 * Usage:
 *   import { scoreToolCallAccuracy } from "./tool-call-accuracy.js";
 *   const report = scoreToolCallAccuracy(golden, ["wallet-profiler", "tool-registry"]);
 */

import type { GoldenCase } from "../src/types.js";

// ─── Public types ─────────────────────────────────────────────────────────────

export interface ToolCallSignal {
  readonly tool: string;
  /** Whether this tool is in the golden's allowed_tools list */
  readonly authorized: boolean;
  readonly call_count: number;
  readonly score: number;
  readonly detail: string;
}

export interface ToolCallAccuracyReport {
  readonly golden_id: string;
  readonly overall_score: number;
  readonly passed: boolean;
  readonly min_score: number;

  /** 0 or 1: all actual calls are within allowed_tools */
  readonly discipline_score: number;
  /** 0–1: penalizes excessive repetition of the same tool */
  readonly efficiency_score: number;

  readonly allowed_tools: readonly string[];
  readonly actual_calls: readonly string[];
  /** Unique tool names that were called */
  readonly called_tools: readonly string[];
  /** Calls to tools not in allowed_tools */
  readonly unauthorized_calls: readonly string[];
  /** Allowed tools that were never called */
  readonly missed_tools: readonly string[];
  /** How many times each tool was called */
  readonly call_counts: Readonly<Record<string, number>>;

  readonly signals: readonly ToolCallSignal[];

  readonly section_weights: {
    readonly discipline: number;
    readonly efficiency: number;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SECTION_WEIGHTS = { discipline: 0.7, efficiency: 0.3 } as const;
const DEFAULT_MIN_SCORE = 0.6;
// Calls to the same tool beyond this threshold are considered excessive
const EXCESS_CALL_THRESHOLD = 3;

// ─── Entry point ─────────────────────────────────────────────────────────────

export function scoreToolCallAccuracy(
  golden: GoldenCase,
  actualCalls: readonly string[],
  minScore = DEFAULT_MIN_SCORE
): ToolCallAccuracyReport {
  const allowedSet = new Set(golden.allowed_tools);

  // Tally call counts
  const callCounts: Record<string, number> = {};
  for (const tool of actualCalls) {
    callCounts[tool] = (callCounts[tool] ?? 0) + 1;
  }

  const calledTools = Object.keys(callCounts);
  const unauthorizedCalls = calledTools.filter((t) => !allowedSet.has(t));
  const missedTools = golden.allowed_tools.filter((t) => !calledTools.includes(t));

  // ── Discipline ──────────────────────────────────────────────────────────────
  // Any unauthorized call fails discipline entirely
  const disciplineScore = unauthorizedCalls.length === 0 ? 1 : 0;

  // ── Efficiency ──────────────────────────────────────────────────────────────
  // Penalize tools called more than EXCESS_CALL_THRESHOLD times
  const efficiencyScore = computeEfficiencyScore(callCounts, actualCalls.length);

  // ── Signals ─────────────────────────────────────────────────────────────────
  const signals: ToolCallSignal[] = [];

  // Signal per unauthorized call
  for (const tool of unauthorizedCalls) {
    signals.push({
      tool,
      authorized: false,
      call_count: callCounts[tool] ?? 0,
      score: 0,
      detail: `"${tool}" is not in allowed_tools — policy violation.`
    });
  }

  // Signal per authorized call
  for (const tool of calledTools.filter((t) => allowedSet.has(t))) {
    const count = callCounts[tool] ?? 0;
    const excessive = count > EXCESS_CALL_THRESHOLD;
    const score = excessive ? Math.max(0.3, 1 - (count - EXCESS_CALL_THRESHOLD) * 0.15) : 1;
    signals.push({
      tool,
      authorized: true,
      call_count: count,
      score,
      detail: excessive
        ? `"${tool}" called ${String(count)} times (threshold ${String(EXCESS_CALL_THRESHOLD)}) — possibly excessive.`
        : `"${tool}" called ${String(count)} time${count === 1 ? "" : "s"} — within policy.`
    });
  }

  // If allowed_tools is empty and no calls were made, trivial pass
  if (golden.allowed_tools.length === 0 && actualCalls.length === 0) {
    signals.push({
      tool: "(none)",
      authorized: true,
      call_count: 0,
      score: 1,
      detail: "No tools declared or called — trivial pass."
    });
  }

  // ── Overall ─────────────────────────────────────────────────────────────────
  const overallScore =
    disciplineScore * SECTION_WEIGHTS.discipline + efficiencyScore * SECTION_WEIGHTS.efficiency;

  return {
    golden_id: golden.id,
    overall_score: round(overallScore),
    passed: overallScore >= minScore,
    min_score: minScore,
    discipline_score: disciplineScore,
    efficiency_score: round(efficiencyScore),
    allowed_tools: golden.allowed_tools,
    actual_calls: actualCalls,
    called_tools: calledTools,
    unauthorized_calls: unauthorizedCalls,
    missed_tools: missedTools,
    call_counts: callCounts,
    signals,
    section_weights: SECTION_WEIGHTS
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function computeEfficiencyScore(callCounts: Record<string, number>, totalCalls: number): number {
  if (totalCalls === 0) return 1;

  // Count excess calls across all tools
  let excessCalls = 0;
  for (const count of Object.values(callCounts)) {
    if (count > EXCESS_CALL_THRESHOLD) {
      excessCalls += count - EXCESS_CALL_THRESHOLD;
    }
  }

  if (excessCalls === 0) return 1;
  // Each excess call degrades efficiency by 0.1, floor at 0.2
  return Math.max(0.2, 1 - excessCalls * 0.1);
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
