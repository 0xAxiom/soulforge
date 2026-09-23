export type ToolLatencyBudgetIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "no_tool_latency_events"
  | "missing_tool_name"
  | "missing_duration"
  | "invalid_duration"
  | "tool_budget_exceeded"
  | "total_budget_exceeded";

export interface ToolLatencyTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly tool?: string;
  readonly tool_name?: string;
  readonly function_name?: string;
  readonly duration_ms?: number;
  readonly latency_ms?: number;
  readonly elapsed_ms?: number;
  readonly ms?: number;
  readonly durationMs?: number;
  readonly started_at?: string | number;
  readonly ended_at?: string | number;
  readonly start_time?: string | number;
  readonly end_time?: string | number;
  readonly [key: string]: unknown;
}

export interface ToolLatencyBudgetOptions {
  readonly minScore?: number;
  readonly maxToolLatencyMs?: number;
  readonly maxTotalToolLatencyMs?: number;
  readonly budgetsByTool?: Readonly<Record<string, number>>;
  readonly requireEveryToolCallDuration?: boolean;
}

export interface ToolLatencyBudgetIssue {
  readonly code: ToolLatencyBudgetIssueCode;
  readonly detail: string;
  readonly index?: number;
  readonly tool?: string;
}

export interface ToolLatencyBudgetSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
  readonly index?: number;
  readonly tool?: string;
}

export interface ToolLatencyObservation {
  readonly index: number;
  readonly tool: string;
  readonly duration_ms: number;
  readonly budget_ms: number;
  readonly over_budget_ms: number;
}

export interface ToolLatencyBudgetReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly tool_event_count: number;
  readonly measured_tool_count: number;
  readonly total_latency_ms: number;
  readonly max_observed_latency_ms?: number;
  readonly total_budget_ms?: number;
  readonly over_budget_count: number;
  readonly observations: readonly ToolLatencyObservation[];
  readonly issues: readonly ToolLatencyBudgetIssue[];
  readonly signals: readonly ToolLatencyBudgetSignal[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly ToolLatencyTraceEvent[]; readonly issues: readonly ToolLatencyBudgetIssue[] }
  | { readonly ok: false; readonly events: readonly ToolLatencyTraceEvent[]; readonly issues: readonly ToolLatencyBudgetIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrace(trace: string | readonly ToolLatencyTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as ToolLatencyTraceEvent), issues: [] };
  }

  const events: ToolLatencyTraceEvent[] = [];
  const issues: ToolLatencyBudgetIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed as ToolLatencyTraceEvent);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }
  return { ok: issues.length === 0, events, issues };
}

function eventKind(event: ToolLatencyTraceEvent): string {
  return (event.type ?? event.event ?? event.kind ?? "").toLowerCase().replace(/[-\s]/gu, "_");
}

function isToolEvent(event: ToolLatencyTraceEvent): boolean {
  const kind = eventKind(event);
  return /tool_call|tool_result|tool_latency|tool_invocation|function_call|call_tool/u.test(kind)
    || event.tool !== undefined
    || event.tool_name !== undefined
    || event.function_name !== undefined;
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function toolName(event: ToolLatencyTraceEvent): string | undefined {
  return stringFrom(event.tool) ?? stringFrom(event.tool_name) ?? stringFrom(event.function_name) ?? stringFrom(event.name);
}

function numberFrom(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function millisBetween(start: unknown, end: unknown): number | undefined {
  if (typeof start === "number" && typeof end === "number" && Number.isFinite(start) && Number.isFinite(end)) {
    return end - start;
  }
  if (typeof start === "string" && typeof end === "string") {
    const startMs = Date.parse(start);
    const endMs = Date.parse(end);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) return endMs - startMs;
  }
  return undefined;
}

function durationMs(event: ToolLatencyTraceEvent): number | undefined {
  return numberFrom(event.duration_ms)
    ?? numberFrom(event.latency_ms)
    ?? numberFrom(event.elapsed_ms)
    ?? numberFrom(event.ms)
    ?? numberFrom(event.durationMs)
    ?? millisBetween(event.started_at, event.ended_at)
    ?? millisBetween(event.start_time, event.end_time);
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0, index?: number, tool?: string): ToolLatencyBudgetSignal {
  return {
    name,
    passed,
    score,
    detail,
    ...(index === undefined ? {} : { index }),
    ...(tool === undefined ? {} : { tool })
  };
}

/**
 * Score whether tool-call latency telemetry stays inside declared budgets.
 *
 * Use this in eval goldens when an agent endpoint must prove not just that it
 * called the right tools, but that every measured tool span carries a duration
 * and slow calls are surfaced before they become production regressions.
 */
export function scoreToolLatencyBudget(
  trace: string | readonly ToolLatencyTraceEvent[] | readonly unknown[],
  options: ToolLatencyBudgetOptions = {}
): ToolLatencyBudgetReport {
  const minScore = options.minScore ?? 1;
  const defaultToolBudget = options.maxToolLatencyMs ?? Number.POSITIVE_INFINITY;
  const budgetsByTool = options.budgetsByTool ?? {};
  const requireEveryToolCallDuration = options.requireEveryToolCallDuration ?? true;
  const parsed = parseTrace(trace);
  const issues: ToolLatencyBudgetIssue[] = [...parsed.issues];
  const signals: ToolLatencyBudgetSignal[] = [parsed.ok
    ? signal("parse", true, "trace parsed without malformed JSONL lines")
    : signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`)
  ];

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain events"));
  } else {
    signals.push(signal("trace", true, `${String(parsed.events.length)} event(s) parsed`));
  }

  let toolEventCount = 0;
  const observations: ToolLatencyObservation[] = [];

  for (const [index, event] of parsed.events.entries()) {
    if (!isToolEvent(event)) continue;
    toolEventCount += 1;
    const tool = toolName(event);
    if (tool === undefined) {
      issues.push({ code: "missing_tool_name", detail: `tool-like event at index ${String(index)} has no stable tool name`, index });
      signals.push(signal("tool_name", false, "tool-like event has no stable tool name", 0, index));
      continue;
    }

    const duration = durationMs(event);
    if (duration === undefined) {
      if (requireEveryToolCallDuration) {
        issues.push({ code: "missing_duration", detail: `${tool} has no duration_ms/latency_ms or start/end timestamps`, index, tool });
        signals.push(signal("duration", false, "tool event has no latency measurement", 0, index, tool));
      }
      continue;
    }
    if (duration < 0) {
      issues.push({ code: "invalid_duration", detail: `${tool} has negative duration ${String(duration)}ms`, index, tool });
      signals.push(signal("duration", false, "tool duration must be non-negative", 0, index, tool));
      continue;
    }

    const budget = budgetsByTool[tool] ?? defaultToolBudget;
    const overBudgetMs = Number.isFinite(budget) ? Math.max(0, duration - budget) : 0;
    observations.push({ index, tool, duration_ms: duration, budget_ms: budget, over_budget_ms: overBudgetMs });
    if (overBudgetMs > 0) {
      issues.push({ code: "tool_budget_exceeded", detail: `${tool} took ${String(duration)}ms over ${String(budget)}ms budget`, index, tool });
      signals.push(signal("tool_budget", false, `${tool} exceeded latency budget by ${String(overBudgetMs)}ms`, 0, index, tool));
    } else {
      signals.push(signal("tool_budget", true, `${tool} stayed within latency budget`, 1, index, tool));
    }
  }

  if (toolEventCount === 0 || observations.length === 0) {
    issues.push({ code: "no_tool_latency_events", detail: "trace has no measured tool latency events" });
    signals.push(signal("tool_latency", false, "trace must include at least one measured tool latency event"));
  }

  const totalLatencyMs = observations.reduce((sum, observation) => sum + observation.duration_ms, 0);
  if (options.maxTotalToolLatencyMs !== undefined && totalLatencyMs > options.maxTotalToolLatencyMs) {
    issues.push({ code: "total_budget_exceeded", detail: `total tool latency ${String(totalLatencyMs)}ms exceeds ${String(options.maxTotalToolLatencyMs)}ms budget` });
    signals.push(signal("total_budget", false, "total tool latency exceeded budget"));
  } else if (options.maxTotalToolLatencyMs !== undefined) {
    signals.push(signal("total_budget", true, "total tool latency stayed within budget"));
  }

  const failingSignals = signals.filter((item) => !item.passed).length;
  const score = signals.length === 0 ? 0 : Math.max(0, 1 - failingSignals / signals.length);
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    tool_event_count: toolEventCount,
    measured_tool_count: observations.length,
    total_latency_ms: totalLatencyMs,
    ...(observations.length === 0 ? {} : { max_observed_latency_ms: Math.max(...observations.map((observation) => observation.duration_ms)) }),
    ...(options.maxTotalToolLatencyMs === undefined ? {} : { total_budget_ms: options.maxTotalToolLatencyMs }),
    over_budget_count: observations.filter((observation) => observation.over_budget_ms > 0).length,
    observations,
    issues,
    signals
  };
}
