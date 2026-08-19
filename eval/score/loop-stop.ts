export type LoopStopIssueCode =
  | "missing_predicates"
  | "malformed_jsonl"
  | "no_stop_match"
  | "step_count_exceeded"
  | "token_budget_exceeded"
  | "events_after_stop"
  | "empty_trace";

export interface LoopStopTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly tool_name?: string;
  readonly function?: { readonly name?: string };
  readonly status?: string;
  readonly result?: string;
  readonly reason?: string;
  readonly content?: string;
  readonly [key: string]: unknown;
}

export interface LoopStopOptions {
  readonly predicates: readonly string[];
  readonly minScore?: number;
  /** When true, any event after the first matched stop predicate is a failure. Default: true. */
  readonly failOnEventsAfterStop?: boolean;
}

export interface LoopStopIssue {
  readonly code: LoopStopIssueCode;
  readonly detail: string;
  readonly index?: number;
}

export interface LoopStopSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
}

export interface LoopStopReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly predicates: readonly string[];
  readonly matched_predicate: string | null;
  readonly stop_index: number | null;
  readonly action_count: number;
  readonly token_count: number;
  readonly signals: readonly LoopStopSignal[];
  readonly issues: readonly LoopStopIssue[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly LoopStopTraceEvent[]; readonly issues: readonly LoopStopIssue[] }
  | { readonly ok: false; readonly events: readonly LoopStopTraceEvent[]; readonly issues: readonly LoopStopIssue[] };

function parseTrace(trace: string | readonly LoopStopTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as LoopStopTraceEvent), issues: [] };
  }

  const events: LoopStopTraceEvent[] = [];
  const issues: LoopStopIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);

  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }

  return { ok: issues.length === 0, events, issues };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(event: LoopStopTraceEvent): string {
  return [event.type, event.event, event.name, event.tool_name, event.status, event.result, event.reason, event.content]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
}

function eventKind(event: LoopStopTraceEvent): string {
  return (event.type ?? event.event ?? "").toLowerCase();
}

function toolName(event: LoopStopTraceEvent): string | undefined {
  if (typeof event.tool_name === "string") return event.tool_name;
  if (typeof event.name === "string" && /tool|function/u.test(eventKind(event))) return event.name;
  if (typeof event.function?.name === "string") return event.function.name;
  return undefined;
}

function isActionEvent(event: LoopStopTraceEvent): boolean {
  const kind = eventKind(event);
  return /tool_call|function_call|action|model_step|step/u.test(kind) && !/result|response/u.test(kind);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function tokenValue(value: unknown): number {
  return isNonNegativeInteger(value) ? value : 0;
}

function nestedTokenValue(event: LoopStopTraceEvent, key: string): number {
  const usage = event.usage;
  if (isRecord(usage)) {
    return tokenValue(usage[key]);
  }
  const attributes = event.attributes;
  if (isRecord(attributes)) {
    const attributeUsage = attributes.usage;
    if (isRecord(attributeUsage)) {
      return tokenValue(attributeUsage[key]);
    }
    return tokenValue(attributes[key]);
  }
  return 0;
}

function tokensForEvent(event: LoopStopTraceEvent): number {
  const totalCandidates = [
    tokenValue(event.total_tokens),
    tokenValue(event.tokens_used),
    tokenValue(event.token_count),
    nestedTokenValue(event, "total_tokens"),
    nestedTokenValue(event, "tokens_used"),
    nestedTokenValue(event, "token_count"),
  ].filter((value) => value > 0);
  if (totalCandidates.length > 0) {
    return Math.max(...totalCandidates);
  }

  const promptTokens = Math.max(tokenValue(event.prompt_tokens), nestedTokenValue(event, "prompt_tokens"));
  const completionTokens = Math.max(tokenValue(event.completion_tokens), nestedTokenValue(event, "completion_tokens"));
  const reasoningTokens = Math.max(tokenValue(event.reasoning_tokens), nestedTokenValue(event, "reasoning_tokens"));
  return promptTokens + completionTokens + reasoningTokens;
}

function tokenCount(events: readonly LoopStopTraceEvent[]): number {
  return events.reduce((sum, event) => sum + tokensForEvent(event), 0);
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0): LoopStopSignal {
  return { name, passed, score, detail };
}

function matchPredicate(
  predicate: string,
  events: readonly LoopStopTraceEvent[],
  actionCount: number,
  totalTokens: number
): { index: number | null; ok: boolean } {
  const [name, arg] = predicate.split(":", 2);
  if (name === "step_count") {
    const max = Number.parseInt(arg ?? "", 10);
    return { index: null, ok: Number.isFinite(max) && actionCount <= max };
  }
  if (name === "tokens_used") {
    const max = Number.parseInt(arg ?? "", 10);
    return { index: null, ok: Number.isFinite(max) && totalTokens <= max };
  }
  if (name === "tool_called") {
    const index = events.findIndex((event) => toolName(event) === arg);
    return { index: index >= 0 ? index : null, ok: index >= 0 };
  }

  const normalized = predicate.replace(/_/gu, " ");
  const index = events.findIndex((event) => textOf(event).includes(predicate) || textOf(event).includes(normalized));
  return { index: index >= 0 ? index : null, ok: index >= 0 };
}

/**
 * Score whether a multi-step loop honored declared `loop_stop` predicates.
 *
 * Research basis: research/2026-05-25-vercel-ai-sdk.md argues stop conditions
 * should be named predicates rather than hidden while-loop magic numbers. This
 * scorer turns those declarations into an executable eval over trace events.
 */
export function scoreLoopStopTrace(
  trace: string | readonly LoopStopTraceEvent[] | readonly unknown[],
  options: LoopStopOptions
): LoopStopReport {
  const minScore = options.minScore ?? 0.8;
  const failOnEventsAfterStop = options.failOnEventsAfterStop ?? true;
  const predicates = options.predicates;
  const parsed = parseTrace(trace);
  const events = parsed.events;
  const issues: LoopStopIssue[] = [...parsed.issues];
  const actionCount = events.filter(isActionEvent).length;
  const totalTokens = tokenCount(events);
  const signals: LoopStopSignal[] = [];

  if (predicates.length === 0) {
    issues.push({ code: "missing_predicates", detail: "no loop_stop predicates were supplied" });
    signals.push(signal("predicates", false, "requires at least one declared stop predicate"));
  } else {
    signals.push(signal("predicates", true, `${String(predicates.length)} predicate(s) supplied`));
  }

  if (events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain at least one event"));
  } else {
    signals.push(signal("trace", true, `${String(events.length)} event(s) parsed`));
  }

  if (!parsed.ok) {
    signals.push(signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`));
  } else {
    signals.push(signal("parse", true, "trace parsed without malformed JSONL lines"));
  }

  let matchedPredicate: string | null = null;
  let stopIndex: number | null = null;
  for (const predicate of predicates) {
    const match = matchPredicate(predicate, events, actionCount, totalTokens);
    if (match.ok) {
      matchedPredicate = predicate;
      stopIndex = match.index;
      break;
    }
  }

  if (matchedPredicate === null) {
    issues.push({ code: "no_stop_match", detail: `none of [${predicates.join(", ")}] matched the trace` });
    signals.push(signal("stop_match", false, "no declared stop predicate matched"));
  } else {
    signals.push(signal("stop_match", true, `matched ${matchedPredicate}`));
  }

  for (const predicate of predicates) {
    if (predicate.startsWith("step_count:")) {
      const max = Number.parseInt(predicate.slice("step_count:".length), 10);
      if (Number.isFinite(max) && actionCount > max) {
        issues.push({ code: "step_count_exceeded", detail: `${String(actionCount)} action events exceeded ${predicate}` });
        signals.push(signal("step_count", false, `${String(actionCount)} actions exceeded ${String(max)}`));
      } else if (Number.isFinite(max)) {
        signals.push(signal("step_count", true, `${String(actionCount)} actions within ${String(max)}`));
      }
    }

    if (predicate.startsWith("tokens_used:")) {
      const max = Number.parseInt(predicate.slice("tokens_used:".length), 10);
      if (Number.isFinite(max) && totalTokens > max) {
        issues.push({ code: "token_budget_exceeded", detail: `${String(totalTokens)} tokens exceeded ${predicate}` });
        signals.push(signal("tokens_used", false, `${String(totalTokens)} tokens exceeded ${String(max)}`));
      } else if (Number.isFinite(max)) {
        signals.push(signal("tokens_used", true, `${String(totalTokens)} tokens within ${String(max)}`));
      }
    }
  }

  if (failOnEventsAfterStop && stopIndex !== null && stopIndex < events.length - 1) {
    issues.push({ code: "events_after_stop", detail: `${String(events.length - stopIndex - 1)} event(s) occurred after stop predicate`, index: stopIndex });
    signals.push(signal("terminal_stop", false, "trace continued after stop predicate"));
  } else {
    signals.push(signal("terminal_stop", true, "no events after matched terminal stop"));
  }

  const score = signals.length === 0 ? 0 : signals.reduce((sum, item) => sum + item.score, 0) / signals.length;
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    predicates,
    matched_predicate: matchedPredicate,
    stop_index: stopIndex,
    action_count: actionCount,
    token_count: totalTokens,
    signals,
    issues,
  };
}
