export type ExpectedToolCallCoverageIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "invalid_expected_tool"
  | "missing_expected_tool"
  | "below_min_calls"
  | "above_max_calls"
  | "unexpected_tool_call"
  | "missing_tool_name";

export interface ToolCallTraceEvent {
  readonly type?: string;
  readonly kind?: string;
  readonly event?: string;
  readonly name?: string;
  readonly tool?: string;
  readonly tool_name?: string;
  readonly toolName?: string;
  readonly function_name?: string;
  readonly functionName?: string;
  readonly args?: unknown;
  readonly input?: unknown;
  readonly [key: string]: unknown;
}

export interface ExpectedToolCall {
  readonly tool: string;
  readonly minCalls?: number;
  readonly maxCalls?: number;
  readonly description?: string;
}

export interface ExpectedToolCallCoverageOptions {
  readonly minScore?: number;
  readonly expectedTools: readonly (string | ExpectedToolCall)[];
  /** When false, any tool not listed in expectedTools becomes an issue. Defaults true. */
  readonly allowUnexpectedTools?: boolean;
}

export interface ExpectedToolCallCoverageIssue {
  readonly code: ExpectedToolCallCoverageIssueCode;
  readonly detail: string;
  readonly tool?: string;
  readonly index?: number;
}

export interface ExpectedToolCallCoverageSignal {
  readonly tool: string;
  readonly expected_min_calls: number;
  readonly expected_max_calls?: number;
  readonly observed_calls: number;
  readonly passed: boolean;
}

export interface ExpectedToolCallCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly tool_call_count: number;
  readonly expected_tool_count: number;
  readonly covered_tool_count: number;
  readonly unexpected_tool_count: number;
  readonly call_counts: Readonly<Record<string, number>>;
  readonly signals: readonly ExpectedToolCallCoverageSignal[];
  readonly issues: readonly ExpectedToolCallCoverageIssue[];
}

type ParsedTrace = { readonly events: readonly ToolCallTraceEvent[]; readonly issues: readonly ExpectedToolCallCoverageIssue[] };

/**
 * Scores whether a trace exercised every required tool at least once (or within
 * configured min/max counts). This complements tool-call accuracy: accuracy
 * asks "were the chosen tools allowed?"; coverage asks "did the eval actually
 * hit the tools this behavior claims to exercise?".
 */
export function scoreExpectedToolCallCoverage(
  trace: string | readonly ToolCallTraceEvent[] | readonly unknown[],
  options: ExpectedToolCallCoverageOptions
): ExpectedToolCallCoverageReport {
  const minScore = options.minScore ?? 1;
  const expected = normalizeExpected(options.expectedTools);
  const allowUnexpected = options.allowUnexpectedTools ?? true;
  const parsed = parseTrace(trace);
  const issues: ExpectedToolCallCoverageIssue[] = [...parsed.issues];
  const counts = new Map<string, number>();
  let toolCallCount = 0;

  for (const [index, event] of parsed.events.entries()) {
    if (!isToolCallEvent(event)) continue;
    toolCallCount += 1;
    const tool = toolName(event);
    if (tool === undefined) {
      issues.push({ code: "missing_tool_name", detail: `tool-like event at index ${String(index)} has no stable tool name`, index });
      continue;
    }
    counts.set(tool, (counts.get(tool) ?? 0) + 1);
  }

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
  }

  const expectedNames = new Set(expected.map((entry) => entry.tool));
  if (!allowUnexpected) {
    for (const [tool, count] of counts.entries()) {
      if (!expectedNames.has(tool)) {
        issues.push({ code: "unexpected_tool_call", detail: `${tool} was called ${String(count)} time(s) but is not expected`, tool });
      }
    }
  }

  const signals: ExpectedToolCallCoverageSignal[] = [];
  for (const entry of expected) {
    const observed = counts.get(entry.tool) ?? 0;
    const minCalls = entry.minCalls ?? 1;
    const maxCalls = entry.maxCalls;
    const passed = observed >= minCalls && (maxCalls === undefined || observed <= maxCalls);
    signals.push({
      tool: entry.tool,
      expected_min_calls: minCalls,
      ...(maxCalls === undefined ? {} : { expected_max_calls: maxCalls }),
      observed_calls: observed,
      passed
    });
    if (observed === 0 && minCalls > 0) issues.push({ code: "missing_expected_tool", detail: `${entry.tool} was not called`, tool: entry.tool });
    else if (observed < minCalls) issues.push({ code: "below_min_calls", detail: `${entry.tool} observed ${String(observed)}/${String(minCalls)} minimum call(s)`, tool: entry.tool });
    if (maxCalls !== undefined && observed > maxCalls) issues.push({ code: "above_max_calls", detail: `${entry.tool} observed ${String(observed)}/${String(maxCalls)} maximum call(s)`, tool: entry.tool });
  }

  const covered = signals.filter((signal) => signal.passed).length;
  const denominator = Math.max(1, signals.length);
  const score = round(Math.max(0, covered / denominator - parsed.issues.length / Math.max(1, parsed.events.length + expected.length)));
  const callCounts = Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    tool_call_count: toolCallCount,
    expected_tool_count: expected.length,
    covered_tool_count: covered,
    unexpected_tool_count: [...counts.keys()].filter((tool) => !expectedNames.has(tool)).length,
    call_counts: callCounts,
    signals,
    issues
  };
}

function parseTrace(trace: string | readonly ToolCallTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { events: trace.filter(isRecord).map((event) => event as ToolCallTraceEvent), issues: [] };
  }
  const events: ToolCallTraceEvent[] = [];
  const issues: ExpectedToolCallCoverageIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as ToolCallTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

function normalizeExpected(expectedTools: readonly (string | ExpectedToolCall)[]): readonly ExpectedToolCall[] {
  if (!Array.isArray(expectedTools) || expectedTools.length === 0) {
    throw new Error("expected tool-call coverage expectedTools must be a non-empty array");
  }
  const seen = new Set<string>();
  return expectedTools.map((entry) => {
    const tool = normalizeToolName(typeof entry === "string" ? entry : entry.tool);
    const minCalls = typeof entry === "string" ? 1 : entry.minCalls ?? 1;
    const maxCalls = typeof entry === "string" ? undefined : entry.maxCalls;
    if (tool.length === 0) throw new Error("expected tool-call coverage tool names must be non-empty strings");
    if (seen.has(tool)) throw new Error(`expected tool-call coverage expected tool '${tool}' is duplicated`);
    if (!Number.isInteger(minCalls) || minCalls < 0) throw new Error(`expected tool-call coverage minCalls for '${tool}' must be a non-negative integer`);
    if (maxCalls !== undefined && (!Number.isInteger(maxCalls) || maxCalls < minCalls)) throw new Error(`expected tool-call coverage maxCalls for '${tool}' must be an integer >= minCalls`);
    seen.add(tool);
    return { tool, minCalls, ...(maxCalls === undefined ? {} : { maxCalls }) };
  });
}

function isToolCallEvent(event: ToolCallTraceEvent): boolean {
  const label = normalizeLabel(stringFrom(event.kind) ?? stringFrom(event.type) ?? stringFrom(event.event) ?? "");
  if (["tool_call", "tool", "function_call", "action"].includes(label)) return true;
  return toolName(event) !== undefined && (event.args !== undefined || event.input !== undefined || label.includes("tool"));
}

function toolName(event: ToolCallTraceEvent): string | undefined {
  return normalizeOptionalToolName(
    stringFrom(event.tool_name) ??
    stringFrom(event.toolName) ??
    stringFrom(event.tool) ??
    stringFrom(event.function_name) ??
    stringFrom(event.functionName) ??
    stringFrom(event.name)
  );
}

function normalizeOptionalToolName(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = normalizeToolName(value);
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeToolName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[\s.-]+/gu, "_");
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
