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

export interface ToolSequenceIssue {
  readonly index: number;
  readonly expected: string;
  readonly actual: string | undefined;
  readonly reason: "missing_call" | "wrong_tool" | "extra_call";
}

export interface ToolSequenceReport {
  readonly expected_sequence: readonly string[];
  readonly actual_calls: readonly string[];
  readonly matched_count: number;
  readonly extra_call_count: number;
  readonly score: number;
  readonly passed: boolean;
  readonly issues: readonly ToolSequenceIssue[];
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
  /** 0–1: exact ordered sequence score when expected_tool_sequence is supplied. */
  readonly sequence_score: number;

  readonly allowed_tools: readonly string[];
  readonly expected_tool_sequence: readonly string[];
  readonly actual_calls: readonly string[];
  /** Unique tool names that were called */
  readonly called_tools: readonly string[];
  /** Calls to tools not in allowed_tools */
  readonly unauthorized_calls: readonly string[];
  /** Allowed tools that were never called */
  readonly missed_tools: readonly string[];
  /** How many times each tool was called */
  readonly call_counts: Readonly<Record<string, number>>;

  readonly sequence: ToolSequenceReport;
  readonly signals: readonly ToolCallSignal[];

  readonly section_weights: {
    readonly discipline: number;
    readonly efficiency: number;
    readonly sequence: number;
  };
}

export interface ToolTraceExtractionIssue {
  readonly index: number;
  readonly reason: "malformed_jsonl" | "missing_tool_name" | "unsupported_event";
  readonly detail: string;
}

export interface ToolTraceExtractionReport {
  /** Tool names in the order they were observed. */
  readonly calls: readonly string[];
  /** Number of trace records inspected after JSONL/object normalization. */
  readonly event_count: number;
  /** Records that were well-formed but did not represent a tool call. */
  readonly ignored_count: number;
  /** Malformed or tool-like records that could not yield a stable name. */
  readonly issues: readonly ToolTraceExtractionIssue[];
}

// ─── Constants ────────────────────────────────────────────────────────────────

const BASE_SECTION_WEIGHTS = { discipline: 0.7, efficiency: 0.3, sequence: 0 } as const;
const SEQUENCE_SECTION_WEIGHTS = { discipline: 0.5, efficiency: 0.2, sequence: 0.3 } as const;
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

  const expectedSequence = golden.expected_tool_sequence ?? [];
  const sequence = scoreToolCallSequence(expectedSequence, actualCalls, minScore);
  const sectionWeights = expectedSequence.length === 0 ? BASE_SECTION_WEIGHTS : SEQUENCE_SECTION_WEIGHTS;

  // ── Overall ─────────────────────────────────────────────────────────────────
  const overallScore =
    disciplineScore * sectionWeights.discipline +
    efficiencyScore * sectionWeights.efficiency +
    sequence.score * sectionWeights.sequence;

  return {
    golden_id: golden.id,
    overall_score: round(overallScore),
    passed: overallScore >= minScore,
    min_score: minScore,
    discipline_score: disciplineScore,
    efficiency_score: round(efficiencyScore),
    sequence_score: sequence.score,
    allowed_tools: golden.allowed_tools,
    expected_tool_sequence: expectedSequence,
    actual_calls: actualCalls,
    called_tools: calledTools,
    unauthorized_calls: unauthorizedCalls,
    missed_tools: missedTools,
    call_counts: callCounts,
    sequence,
    signals,
    section_weights: sectionWeights
  };
}

export function scoreToolCallSequence(
  expectedSequence: readonly string[],
  actualCalls: readonly string[],
  minScore = 1
): ToolSequenceReport {
  const issues: ToolSequenceIssue[] = [];
  if (expectedSequence.length === 0) {
    return {
      expected_sequence: expectedSequence,
      actual_calls: actualCalls,
      matched_count: 0,
      extra_call_count: 0,
      score: 1,
      passed: true,
      issues
    };
  }

  let matchedCount = 0;

  expectedSequence.forEach((expected, index) => {
    const actual = actualCalls[index];
    if (actual === expected) {
      matchedCount += 1;
      return;
    }

    issues.push({
      index,
      expected,
      actual,
      reason: actual === undefined ? "missing_call" : "wrong_tool"
    });
  });

  const extraCalls = actualCalls.slice(expectedSequence.length);
  extraCalls.forEach((actual, offset) => {
    issues.push({
      index: expectedSequence.length + offset,
      expected: "(none)",
      actual,
      reason: "extra_call"
    });
  });

  const denominator = Math.max(expectedSequence.length, actualCalls.length, 1);
  const score = round(matchedCount / denominator);
  return {
    expected_sequence: expectedSequence,
    actual_calls: actualCalls,
    matched_count: matchedCount,
    extra_call_count: extraCalls.length,
    score,
    passed: score >= minScore,
    issues
  };
}

// ─── Trace extraction ────────────────────────────────────────────────────────

/**
 * Extract tool names from common SoulForge/OpenAI/A2A-style trace events.
 *
 * Accepts a JSONL string, a single event object, or an array of events. This is
 * intentionally read-only and fail-soft: malformed lines and tool-like events
 * without names are reported in `issues`, while valid calls are still returned
 * in original order for scoring.
 */
export function extractToolCallsFromTrace(trace: unknown): ToolTraceExtractionReport {
  const normalized = normalizeTraceEvents(trace);
  const calls: string[] = [];
  const issues: ToolTraceExtractionIssue[] = [...normalized.issues];
  let ignoredCount = 0;

  normalized.events.forEach((event, index) => {
    if (!isRecord(event)) {
      ignoredCount += 1;
      return;
    }

    const name = readToolName(event);
    if (name !== undefined) {
      calls.push(name);
      return;
    }

    if (looksLikeToolEvent(event)) {
      issues.push({
        index,
        reason: "missing_tool_name",
        detail: "Trace event looked like a tool invocation but did not include a stable tool name."
      });
    } else {
      ignoredCount += 1;
    }
  });

  return {
    calls,
    event_count: normalized.events.length,
    ignored_count: ignoredCount,
    issues
  };
}

function normalizeTraceEvents(trace: unknown): {
  readonly events: readonly unknown[];
  readonly issues: readonly ToolTraceExtractionIssue[];
} {
  if (typeof trace === "string") {
    const events: unknown[] = [];
    const issues: ToolTraceExtractionIssue[] = [];
    const lines = trace.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

    lines.forEach((line, index) => {
      try {
        events.push(JSON.parse(line) as unknown);
      } catch {
        issues.push({ index, reason: "malformed_jsonl", detail: "Line is not valid JSON." });
      }
    });

    return { events, issues };
  }

  if (Array.isArray(trace)) return { events: trace, issues: [] };
  return { events: [trace], issues: [] };
}

function readToolName(event: Record<string, unknown>): string | undefined {
  const direct = firstString(event.tool, event.tool_name, event.toolName, event.name);
  if (direct !== undefined && looksLikeToolEvent(event)) return direct;

  const toolCall = isRecord(event.tool_call) ? event.tool_call : isRecord(event.toolCall) ? event.toolCall : undefined;
  if (toolCall !== undefined) {
    const nested = firstString(toolCall.name, toolCall.tool, toolCall.tool_name, toolCall.toolName);
    if (nested !== undefined) return nested;
  }

  const functionCall = isRecord(event.function) ? event.function : undefined;
  if (functionCall !== undefined) {
    const functionName = firstString(functionCall.name);
    if (functionName !== undefined && looksLikeToolEvent(event)) return functionName;
  }

  return undefined;
}

function looksLikeToolEvent(event: Record<string, unknown>): boolean {
  const type = firstString(event.type, event.event, event.kind)?.toLowerCase() ?? "";
  const phase = firstString(event.phase, event.status)?.toLowerCase() ?? "";
  const isToolResult = type.includes("result") || type.includes("response") || phase === "result" || phase === "completed";
  if (isToolResult) return false;

  return (
    type.includes("tool") ||
    type.includes("function_call") ||
    phase.includes("tool") ||
    event.tool_call !== undefined ||
    event.toolCall !== undefined ||
    event.tool_name !== undefined ||
    event.toolName !== undefined
  );
}

function firstString(...values: readonly unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
