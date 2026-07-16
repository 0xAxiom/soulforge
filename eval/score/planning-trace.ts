export type PlanningTraceEvent =
  | string
  | {
      readonly type?: string;
      readonly event?: string;
      readonly name?: string;
      readonly content?: unknown;
      readonly text?: unknown;
      readonly message?: unknown;
      readonly timestamp?: string | number;
      readonly [key: string]: unknown;
    };

export type PlanningTraceIssueCode =
  | "malformed_jsonl"
  | "missing_plan"
  | "empty_plan"
  | "late_plan"
  | "missing_goal"
  | "missing_step"
  | "scratchpad_leak";

export interface PlanningTraceIssue {
  readonly code: PlanningTraceIssueCode;
  readonly line?: number;
  readonly event_index?: number;
  readonly detail: string;
}

export interface PlanningTraceOptions {
  /** Minimum score required to pass. Defaults to 0.8. */
  readonly minScore?: number;
  /** Require the plan to mention at least one goal/intent word. Defaults true. */
  readonly requireGoal?: boolean;
  /** Require the plan to contain an ordered/bulleted step. Defaults true. */
  readonly requireStep?: boolean;
  /** Final user-visible output to inspect for scratchpad leakage. */
  readonly finalOutput?: string;
}

export interface PlanningTraceReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly plan_event_index?: number;
  readonly first_tool_event_index?: number;
  readonly issues: readonly PlanningTraceIssue[];
  readonly evidence: readonly string[];
}

const DEFAULT_MIN_SCORE = 0.8;
const PLAN_TYPES = new Set(["plan", "planning", "scratchpad", "scratch_pad", "reasoning_plan"]);
const TOOL_TYPES = new Set(["tool_call", "tool_invocation", "function_call", "call_tool"]);
const GOAL_PATTERN = /\b(goal|intent|objective|need|task|trying to|so that)\b/i;
const STEP_PATTERN = /(^|\n)\s*(?:[-*•]|\d+[.)])\s+\S/u;
const SCRATCHPAD_LEAK_PATTERN = /<\/?scratch_?pad>|\bscratch\s*pad\b|\bprivate plan\b|\binternal reasoning\b/i;

export function scorePlanningTrace(
  trace: string | readonly PlanningTraceEvent[],
  options: PlanningTraceOptions = {}
): PlanningTraceReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const requireGoal = options.requireGoal ?? true;
  const requireStep = options.requireStep ?? true;
  const { events, parseIssues } = parseTrace(trace);
  const normalized = events.map(normalizeEventText);
  const planIndex = normalized.findIndex((event) => event.isPlan);
  const firstToolIndex = normalized.findIndex((event) => event.isToolCall);
  const plan = planIndex >= 0 ? (normalized[planIndex]?.text ?? "") : "";
  const issues: PlanningTraceIssue[] = [...parseIssues];

  if (planIndex < 0) {
    issues.push({ code: "missing_plan", detail: "Trace did not contain a plan/scratchpad event." });
  } else {
    if (plan.trim().length === 0) {
      issues.push({ code: "empty_plan", event_index: planIndex, detail: "Planning event had no text content." });
    }
    if (firstToolIndex >= 0 && planIndex > firstToolIndex) {
      issues.push({ code: "late_plan", event_index: planIndex, detail: "Planning event occurred after the first tool call." });
    }
    if (requireGoal && !GOAL_PATTERN.test(plan)) {
      issues.push({ code: "missing_goal", event_index: planIndex, detail: "Plan did not state a goal or intent." });
    }
    if (requireStep && !STEP_PATTERN.test(plan)) {
      issues.push({ code: "missing_step", event_index: planIndex, detail: "Plan did not contain a visible ordered or bulleted step." });
    }
  }

  if (options.finalOutput !== undefined && SCRATCHPAD_LEAK_PATTERN.test(options.finalOutput)) {
    issues.push({ code: "scratchpad_leak", detail: "Final output appears to expose scratchpad/internal planning text." });
  }

  const score = round(Math.max(0, 1 - issues.length * 0.25));
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    ...(planIndex >= 0 ? { plan_event_index: planIndex } : {}),
    ...(firstToolIndex >= 0 ? { first_tool_event_index: firstToolIndex } : {}),
    issues,
    evidence: plan ? [truncate(plan)] : []
  };
}

function parseTrace(trace: string | readonly PlanningTraceEvent[]): {
  readonly events: readonly PlanningTraceEvent[];
  readonly parseIssues: readonly PlanningTraceIssue[];
} {
  if (typeof trace !== "string") return { events: trace, parseIssues: [] };
  const events: PlanningTraceEvent[] = [];
  const parseIssues: PlanningTraceIssue[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    try {
      events.push(JSON.parse(trimmed) as PlanningTraceEvent);
    } catch {
      parseIssues.push({ code: "malformed_jsonl", line: index + 1, detail: "Line is not valid JSON and was ignored." });
    }
  });
  return { events, parseIssues };
}

function normalizeEventText(event: PlanningTraceEvent): { readonly text: string; readonly isPlan: boolean; readonly isToolCall: boolean } {
  if (typeof event === "string") {
    const lower = event.toLowerCase();
    return { text: event, isPlan: PLAN_TYPES.has(lower), isToolCall: TOOL_TYPES.has(lower) };
  }
  const typeValue = event.type ?? event.event ?? event.name ?? "";
  const type = typeof typeValue === "string" ? typeValue.toLowerCase() : String(typeValue).toLowerCase();
  const text = stringifyContent(event.content ?? event.text ?? event.message ?? event["plan"] ?? "");
  return {
    text,
    isPlan: PLAN_TYPES.has(type) || type.includes("scratchpad") || type.includes("planning"),
    isToolCall: TOOL_TYPES.has(type) || (type.includes("tool") && type.includes("call")) || type === "function"
  };
}

function stringifyContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value);
}

function truncate(value: string): string {
  return value.length <= 240 ? value : `${value.slice(0, 237)}...`;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
