/**
 * Trace Integrity Scorer
 *
 * Checks replay-breaking trace gaps: missing correlation ids, mixed trace/session/turn ids,
 * duplicate span or receipt ids, orphan parent spans, negative durations, and timestamp regressions.
 */
export type TraceIntegrityEvent = Readonly<Record<string, unknown>>;

export type TraceIntegrityIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_trace_id"
  | "missing_session_id"
  | "missing_turn_id"
  | "mixed_trace_id"
  | "mixed_session_id"
  | "mixed_turn_id"
  | "duplicate_span_id"
  | "orphan_parent_span"
  | "duplicate_receipt_id"
  | "negative_duration_ms"
  | "timestamp_regression";

export interface TraceIntegrityIssue {
  readonly code: TraceIntegrityIssueCode;
  readonly event_index: number;
  readonly detail: string;
  readonly value?: string;
}

export interface TraceIntegrityOptions {
  readonly minScore?: number;
  readonly requireTraceId?: boolean;
  readonly requireSessionId?: boolean;
  readonly requireTurnId?: boolean;
  readonly requireUniqueReceiptIds?: boolean;
  readonly enforceMonotonicTimestamps?: boolean;
}

export interface TraceIntegrityReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly trace_ids: readonly string[];
  readonly session_ids: readonly string[];
  readonly turn_ids: readonly string[];
  readonly span_count: number;
  readonly receipt_count: number;
  readonly issue_count: number;
  readonly issues: readonly TraceIntegrityIssue[];
}

export function scoreTraceIntegrity(
  trace: string | readonly TraceIntegrityEvent[],
  options: TraceIntegrityOptions = {}
): TraceIntegrityReport {
  const minScore = options.minScore ?? 1;
  const requireTraceId = options.requireTraceId ?? true;
  const requireSessionId = options.requireSessionId ?? true;
  const requireTurnId = options.requireTurnId ?? true;
  const requireUniqueReceiptIds = options.requireUniqueReceiptIds ?? true;
  const enforceMonotonicTimestamps = options.enforceMonotonicTimestamps ?? true;
  const parsed = normalizeTrace(trace);
  const issues: TraceIntegrityIssue[] = [...parsed.issues];
  const traceIds = new Set<string>();
  const sessionIds = new Set<string>();
  const turnIds = new Set<string>();
  const spanIds = new Map<string, number>();
  const parentSpanRefs: { parent: string; index: number }[] = [];
  const receiptIds = new Map<string, number>();
  let previousTimestamp: number | undefined;

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", event_index: -1, detail: "trace has no events" });
  }

  parsed.events.forEach((event, index) => {
    const traceId = extractString(event, "trace_id", "traceId");
    const sessionId = extractString(event, "session_id", "sessionId");
    const turnId = extractString(event, "turn_id", "turnId");
    const spanId = extractString(event, "span_id", "spanId");
    const parentSpanId = extractString(event, "parent_span_id", "parentSpanId");
    const receiptId = extractString(event, "receipt_id", "receiptId");

    if (traceId === undefined) {
      if (requireTraceId) issues.push({ code: "missing_trace_id", event_index: index, detail: "event is missing trace_id" });
    } else traceIds.add(traceId);

    if (sessionId === undefined) {
      if (requireSessionId) issues.push({ code: "missing_session_id", event_index: index, detail: "event is missing session_id" });
    } else sessionIds.add(sessionId);

    if (turnId === undefined) {
      if (requireTurnId) issues.push({ code: "missing_turn_id", event_index: index, detail: "event is missing turn_id" });
    } else turnIds.add(turnId);

    if (spanId !== undefined) {
      const firstIndex = spanIds.get(spanId);
      if (firstIndex !== undefined) {
        issues.push({ code: "duplicate_span_id", event_index: index, detail: `span_id duplicates event ${String(firstIndex)}`, value: spanId });
      } else spanIds.set(spanId, index);
    }

    if (parentSpanId !== undefined) parentSpanRefs.push({ parent: parentSpanId, index });

    if (receiptId !== undefined) {
      const firstIndex = receiptIds.get(receiptId);
      if (firstIndex !== undefined && requireUniqueReceiptIds) {
        issues.push({ code: "duplicate_receipt_id", event_index: index, detail: `receipt_id duplicates event ${String(firstIndex)}`, value: receiptId });
      } else receiptIds.set(receiptId, index);
    }

    const durationMs = extractNumber(event, "duration_ms", "durationMs", "latency_ms", "latencyMs");
    if (durationMs !== undefined && durationMs < 0) {
      issues.push({ code: "negative_duration_ms", event_index: index, detail: "event duration/latency is negative", value: String(durationMs) });
    }

    const timestamp = extractTimestamp(event);
    if (timestamp !== undefined && enforceMonotonicTimestamps) {
      if (previousTimestamp !== undefined && timestamp < previousTimestamp) {
        issues.push({ code: "timestamp_regression", event_index: index, detail: "event timestamp is earlier than the previous timestamp", value: new Date(timestamp).toISOString() });
      }
      previousTimestamp = timestamp;
    }
  });

  if (traceIds.size > 1) issues.push({ code: "mixed_trace_id", event_index: -1, detail: "trace slice contains multiple trace_id values", value: [...traceIds].join(",") });
  if (sessionIds.size > 1) issues.push({ code: "mixed_session_id", event_index: -1, detail: "trace slice contains multiple session_id values", value: [...sessionIds].join(",") });
  if (turnIds.size > 1) issues.push({ code: "mixed_turn_id", event_index: -1, detail: "trace slice contains multiple turn_id values", value: [...turnIds].join(",") });

  for (const ref of parentSpanRefs) {
    if (!spanIds.has(ref.parent)) {
      issues.push({ code: "orphan_parent_span", event_index: ref.index, detail: "parent_span_id does not reference an observed span_id", value: ref.parent });
    }
  }

  const score = round(Math.max(0, 1 - issues.length / Math.max(1, parsed.events.length * 3)));
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    trace_ids: [...traceIds],
    session_ids: [...sessionIds],
    turn_ids: [...turnIds],
    span_count: spanIds.size,
    receipt_count: receiptIds.size,
    issue_count: issues.length,
    issues
  };
}

function normalizeTrace(trace: string | readonly TraceIntegrityEvent[]): { readonly events: readonly TraceIntegrityEvent[]; readonly issues: readonly TraceIntegrityIssue[] } {
  if (typeof trace !== "string") return { events: trace, issues: [] };
  const events: TraceIntegrityEvent[] = [];
  const issues: TraceIntegrityIssue[] = [];
  trace.split(/\r?\n/u).filter((line) => line.trim().length > 0).forEach((line, index) => {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) events.push(parsed);
      else issues.push({ code: "malformed_jsonl", event_index: index, detail: "JSONL line is not an object" });
    } catch {
      issues.push({ code: "malformed_jsonl", event_index: index, detail: "JSONL line is not valid JSON" });
    }
  });
  return { events, issues };
}

function extractString(event: TraceIntegrityEvent, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = event[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function extractNumber(event: TraceIntegrityEvent, ...keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = event[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function extractTimestamp(event: TraceIntegrityEvent): number | undefined {
  const raw = extractString(event, "timestamp", "created_at", "createdAt", "time");
  if (raw === undefined) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isRecord(value: unknown): value is TraceIntegrityEvent {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
