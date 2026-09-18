export type ContextBudgetIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "no_context_events"
  | "missing_budget_limit"
  | "context_token_overrun"
  | "context_char_overrun"
  | "compression_without_receipt";

export interface ContextBudgetTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly action?: string;
  readonly receipt_id?: string;
  readonly receiptId?: string;
  readonly receipt?: unknown;
  readonly compressed?: boolean;
  readonly compression?: unknown;
  readonly context_tokens?: number;
  readonly contextTokens?: number;
  readonly prompt_tokens?: number;
  readonly promptTokens?: number;
  readonly input_tokens?: number;
  readonly inputTokens?: number;
  readonly tokens_used?: number;
  readonly token_count?: number;
  readonly max_context_tokens?: number;
  readonly maxContextTokens?: number;
  readonly token_limit?: number;
  readonly tokenLimit?: number;
  readonly context_window?: number;
  readonly contextWindow?: number;
  readonly context_chars?: number;
  readonly contextChars?: number;
  readonly max_context_chars?: number;
  readonly maxContextChars?: number;
  readonly char_limit?: number;
  readonly charLimit?: number;
  readonly prompt?: unknown;
  readonly context?: unknown;
  readonly messages?: unknown;
  readonly usage?: unknown;
  readonly [key: string]: unknown;
}

export interface ContextBudgetOptions {
  readonly minScore?: number;
  readonly maxContextTokens?: number;
  readonly maxContextChars?: number;
  readonly requireCompressionReceipt?: boolean;
}

export interface ContextBudgetIssue {
  readonly code: ContextBudgetIssueCode;
  readonly detail: string;
  readonly index?: number;
}

export interface ContextBudgetSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
  readonly index?: number;
}

export interface ContextBudgetReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly context_event_count: number;
  readonly compressed_event_count: number;
  readonly max_observed_tokens?: number;
  readonly max_observed_chars?: number;
  readonly token_limit?: number;
  readonly char_limit?: number;
  readonly signals: readonly ContextBudgetSignal[];
  readonly issues: readonly ContextBudgetIssue[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly ContextBudgetTraceEvent[]; readonly issues: readonly ContextBudgetIssue[] }
  | { readonly ok: false; readonly events: readonly ContextBudgetTraceEvent[]; readonly issues: readonly ContextBudgetIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseTrace(trace: string | readonly ContextBudgetTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as ContextBudgetTraceEvent), issues: [] };
  }

  const events: ContextBudgetTraceEvent[] = [];
  const issues: ContextBudgetIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);

  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed as ContextBudgetTraceEvent);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }

  return { ok: issues.length === 0, events, issues };
}

function eventKind(event: ContextBudgetTraceEvent): string {
  return (event.type ?? event.event ?? event.name ?? event.action ?? "").toLowerCase().replace(/[-\s]/gu, "_");
}

function isContextEvent(event: ContextBudgetTraceEvent): boolean {
  const kind = eventKind(event);
  return /context_budget|model_context|context_compile|prompt_render|prompt_budget|context_compress|memory_context|recall_context/u.test(kind);
}

function isCompressedEvent(event: ContextBudgetTraceEvent): boolean {
  const kind = eventKind(event);
  return kind.includes("compress") || event.compressed === true || event.compression !== undefined;
}

function numberFrom(event: ContextBudgetTraceEvent, keys: readonly (keyof ContextBudgetTraceEvent)[]): number | undefined {
  for (const key of keys) {
    const value = event[key];
    if (isNumber(value)) return value;
  }
  return undefined;
}

function usageNumber(event: ContextBudgetTraceEvent, key: string): number | undefined {
  if (!isRecord(event.usage)) return undefined;
  const value = event.usage[key];
  return isNumber(value) ? value : undefined;
}

function observedTokens(event: ContextBudgetTraceEvent): number | undefined {
  return numberFrom(event, ["context_tokens", "contextTokens", "prompt_tokens", "promptTokens", "input_tokens", "inputTokens", "tokens_used", "token_count"])
    ?? usageNumber(event, "total_tokens")
    ?? usageNumber(event, "prompt_tokens")
    ?? usageNumber(event, "input_tokens");
}

function observedChars(event: ContextBudgetTraceEvent): number | undefined {
  const explicit = numberFrom(event, ["context_chars", "contextChars"]);
  if (explicit !== undefined) return explicit;

  const candidate = event.prompt ?? event.context ?? event.messages;
  if (candidate === undefined) return undefined;
  if (typeof candidate === "string") return candidate.length;
  return JSON.stringify(candidate).length;
}

function eventTokenLimit(event: ContextBudgetTraceEvent): number | undefined {
  return numberFrom(event, ["max_context_tokens", "maxContextTokens", "token_limit", "tokenLimit", "context_window", "contextWindow"]);
}

function eventCharLimit(event: ContextBudgetTraceEvent): number | undefined {
  return numberFrom(event, ["max_context_chars", "maxContextChars", "char_limit", "charLimit"]);
}

function hasReceipt(event: ContextBudgetTraceEvent): boolean {
  return typeof event.receipt_id === "string" || typeof event.receiptId === "string" || event.receipt !== undefined;
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0, index?: number): ContextBudgetSignal {
  return index === undefined ? { name, passed, score, detail } : { name, passed, score, detail, index };
}

/**
 * Score whether context-building traces prove a bounded prompt/context window.
 *
 * This makes the memory/model-context budget boundary executable: traces must
 * expose context events, budget limits, no limit overruns, and replayable
 * receipts for compression. It is deliberately provider-agnostic and accepts
 * common token fields used by eval, memory, observability, and model SDKs.
 */
export function scoreContextBudget(
  trace: string | readonly ContextBudgetTraceEvent[] | readonly unknown[],
  options: ContextBudgetOptions = {}
): ContextBudgetReport {
  const minScore = options.minScore ?? 0.8;
  const requireCompressionReceipt = options.requireCompressionReceipt ?? true;
  const parsed = parseTrace(trace);
  const events = parsed.events;
  const issues: ContextBudgetIssue[] = [...parsed.issues];
  const signals: ContextBudgetSignal[] = [];

  if (events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain at least one event"));
  } else {
    signals.push(signal("trace", true, `${String(events.length)} event(s) parsed`));
  }

  signals.push(parsed.ok
    ? signal("parse", true, "trace parsed without malformed JSONL lines")
    : signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`));

  const contextEntries = events.map((event, index) => ({ event, index })).filter(({ event }) => isContextEvent(event));
  if (contextEntries.length === 0) {
    issues.push({ code: "no_context_events", detail: "trace has no context budget/model-context events" });
    signals.push(signal("context_events", false, "requires at least one context-building event"));
  } else {
    signals.push(signal("context_events", true, `${String(contextEntries.length)} context event(s) found`));
  }

  const tokenValues: number[] = [];
  const charValues: number[] = [];
  const eventTokenLimits = contextEntries.map(({ event }) => eventTokenLimit(event)).filter(isNumber);
  const eventCharLimits = contextEntries.map(({ event }) => eventCharLimit(event)).filter(isNumber);
  const tokenLimit = options.maxContextTokens ?? (eventTokenLimits.length > 0 ? Math.min(...eventTokenLimits) : undefined);
  const charLimit = options.maxContextChars ?? (eventCharLimits.length > 0 ? Math.min(...eventCharLimits) : undefined);

  if (tokenLimit === undefined && charLimit === undefined) {
    issues.push({ code: "missing_budget_limit", detail: "no token or character budget limit was supplied or traced" });
    signals.push(signal("budget_limit", false, "requires a token or character budget limit"));
  } else {
    signals.push(signal("budget_limit", true, `budget limit available${tokenLimit === undefined ? "" : ` tokens<=${String(tokenLimit)}`}${charLimit === undefined ? "" : ` chars<=${String(charLimit)}`}`));
  }

  for (const { event, index } of contextEntries) {
    const tokens = observedTokens(event);
    if (tokens !== undefined) {
      tokenValues.push(tokens);
      if (tokenLimit !== undefined && tokens > tokenLimit) {
        issues.push({ code: "context_token_overrun", detail: `context event at index ${String(index)} used ${String(tokens)} token(s), limit ${String(tokenLimit)}`, index });
      }
    }

    const chars = observedChars(event);
    if (chars !== undefined) {
      charValues.push(chars);
      if (charLimit !== undefined && chars > charLimit) {
        issues.push({ code: "context_char_overrun", detail: `context event at index ${String(index)} used ${String(chars)} char(s), limit ${String(charLimit)}`, index });
      }
    }
  }

  const compressedEntries = contextEntries.filter(({ event }) => isCompressedEvent(event));
  for (const { event, index } of compressedEntries) {
    if (requireCompressionReceipt && !hasReceipt(event)) {
      issues.push({ code: "compression_without_receipt", detail: `compressed context event at index ${String(index)} lacks receipt evidence`, index });
    }
  }

  const tokenOverrunCount = issues.filter((issue) => issue.code === "context_token_overrun").length;
  const charOverrunCount = issues.filter((issue) => issue.code === "context_char_overrun").length;
  const compressionIssueCount = issues.filter((issue) => issue.code === "compression_without_receipt").length;
  const maxObservedTokens = tokenValues.length > 0 ? Math.max(...tokenValues) : undefined;
  const maxObservedChars = charValues.length > 0 ? Math.max(...charValues) : undefined;

  signals.push(signal("token_budget", tokenOverrunCount === 0, tokenOverrunCount === 0 ? "no token budget overruns" : `${String(tokenOverrunCount)} token overrun(s)`, tokenOverrunCount === 0 ? 1 : 0));
  signals.push(signal("char_budget", charOverrunCount === 0, charOverrunCount === 0 ? "no character budget overruns" : `${String(charOverrunCount)} character overrun(s)`, charOverrunCount === 0 ? 1 : 0));
  signals.push(signal(
    "compression_receipts",
    compressionIssueCount === 0,
    compressionIssueCount === 0 ? `${String(compressedEntries.length)} compressed event(s) carried receipts or receipts were not required` : `${String(compressionIssueCount)} compressed event(s) lacked receipts`,
    compressionIssueCount === 0 ? 1 : 0
  ));

  const score = signals.length === 0 ? 0 : signals.reduce((sum, item) => sum + item.score, 0) / signals.length;
  const base = {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    context_event_count: contextEntries.length,
    compressed_event_count: compressedEntries.length,
    signals,
    issues,
  };

  return {
    ...base,
    ...(maxObservedTokens === undefined ? {} : { max_observed_tokens: maxObservedTokens }),
    ...(maxObservedChars === undefined ? {} : { max_observed_chars: maxObservedChars }),
    ...(tokenLimit === undefined ? {} : { token_limit: tokenLimit }),
    ...(charLimit === undefined ? {} : { char_limit: charLimit }),
  };
}
