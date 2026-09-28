export type ReceiptLatencyIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "no_receipt_events"
  | "missing_required_receipt"
  | "receipt_after_response"
  | "missing_latency_evidence"
  | "receipt_latency_exceeded"
  | "invalid_latency";

export interface ReceiptLatencyTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly receipt?: string;
  readonly receipt_name?: string;
  readonly receipt_id?: string;
  readonly tool?: string;
  readonly tool_name?: string;
  readonly action?: string;
  readonly route?: string;
  readonly ok?: boolean;
  readonly status?: string | number;
  readonly timestamp?: string | number;
  readonly ts?: string | number;
  readonly time?: string | number;
  readonly created_at?: string | number;
  readonly started_at?: string | number;
  readonly ended_at?: string | number;
  readonly start_time?: string | number;
  readonly end_time?: string | number;
  readonly duration_ms?: number;
  readonly latency_ms?: number;
  readonly elapsed_ms?: number;
  readonly ms?: number;
  readonly durationMs?: number;
  readonly [key: string]: unknown;
}

export interface ExpectedReceiptLatency {
  readonly name: string;
  readonly maxLatencyMs?: number;
  readonly description?: string;
}

export interface ReceiptLatencyOptions {
  readonly minScore?: number;
  readonly expectedReceipts?: readonly (string | ExpectedReceiptLatency)[];
  readonly maxReceiptLatencyMs?: number;
  readonly requireLatencyEvidence?: boolean;
}

export interface ReceiptLatencyIssue {
  readonly code: ReceiptLatencyIssueCode;
  readonly detail: string;
  readonly index?: number;
  readonly receipt?: string;
}

export interface ReceiptLatencySignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
  readonly index?: number;
  readonly receipt?: string;
}

export interface ReceiptLatencyObservation {
  readonly index: number;
  readonly receipt: string;
  readonly latency_ms?: number;
  readonly budget_ms?: number;
  readonly response_index?: number;
}

export interface ReceiptLatencyReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly receipt_event_count: number;
  readonly expected_receipt_count: number;
  readonly measured_receipt_count: number;
  readonly response_event_count: number;
  readonly observations: readonly ReceiptLatencyObservation[];
  readonly issues: readonly ReceiptLatencyIssue[];
  readonly signals: readonly ReceiptLatencySignal[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly ReceiptLatencyTraceEvent[]; readonly issues: readonly ReceiptLatencyIssue[] }
  | { readonly ok: false; readonly events: readonly ReceiptLatencyTraceEvent[]; readonly issues: readonly ReceiptLatencyIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrace(trace: string | readonly ReceiptLatencyTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as ReceiptLatencyTraceEvent), issues: [] };
  }

  const events: ReceiptLatencyTraceEvent[] = [];
  const issues: ReceiptLatencyIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed as ReceiptLatencyTraceEvent);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }
  return { ok: issues.length === 0, events, issues };
}

function eventKind(event: ReceiptLatencyTraceEvent): string {
  return (event.type ?? event.event ?? event.kind ?? "").toLowerCase().replace(/[-\s]/gu, "_");
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function numberFrom(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function timestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function eventTimeMs(event: ReceiptLatencyTraceEvent): number | undefined {
  return timestampMs(event.timestamp) ?? timestampMs(event.ts) ?? timestampMs(event.time) ?? timestampMs(event.created_at) ?? timestampMs(event.ended_at);
}

function millisBetween(start: unknown, end: unknown): number | undefined {
  const startMs = timestampMs(start);
  const endMs = timestampMs(end);
  if (startMs === undefined || endMs === undefined) return undefined;
  return endMs - startMs;
}

function explicitLatencyMs(event: ReceiptLatencyTraceEvent): number | undefined {
  return numberFrom(event.latency_ms)
    ?? numberFrom(event.duration_ms)
    ?? numberFrom(event.elapsed_ms)
    ?? numberFrom(event.ms)
    ?? numberFrom(event.durationMs)
    ?? millisBetween(event.started_at, event.ended_at)
    ?? millisBetween(event.start_time, event.end_time);
}

function receiptName(event: ReceiptLatencyTraceEvent): string | undefined {
  return stringFrom(event.receipt_name)
    ?? stringFrom(event.receipt)
    ?? stringFrom(event.name)
    ?? stringFrom(event.tool)
    ?? stringFrom(event.tool_name)
    ?? stringFrom(event.action)
    ?? stringFrom(event.route);
}

function isReceiptEvent(event: ReceiptLatencyTraceEvent): boolean {
  const kind = eventKind(event);
  return /receipt|payment_verified|x402_verified|paid_route_verified|idempotency_commit/u.test(kind)
    || event.receipt_id !== undefined
    || event.receipt_name !== undefined;
}

function isResponseEvent(event: ReceiptLatencyTraceEvent): boolean {
  const kind = eventKind(event);
  return /response_sent|endpoint_response|http_response|reply_sent|return_response/u.test(kind);
}

function isStartEvent(event: ReceiptLatencyTraceEvent): boolean {
  const kind = eventKind(event);
  return /request_start|endpoint_request|tool_call|economic_action|paid_route_start|handler_start/u.test(kind);
}

function namesMatch(event: ReceiptLatencyTraceEvent, expected: string): boolean {
  const actual = receiptName(event);
  return actual === expected || stringFrom(event.receipt_id) === expected;
}

function normalizeExpected(input: readonly (string | ExpectedReceiptLatency)[] | undefined): readonly ExpectedReceiptLatency[] {
  return (input ?? []).map((receipt) => typeof receipt === "string" ? { name: receipt } : receipt);
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0, index?: number, receipt?: string): ReceiptLatencySignal {
  return {
    name,
    passed,
    score,
    detail,
    ...(index === undefined ? {} : { index }),
    ...(receipt === undefined ? {} : { receipt })
  };
}

function findPriorStart(events: readonly ReceiptLatencyTraceEvent[], receipt: ReceiptLatencyTraceEvent, index: number): ReceiptLatencyTraceEvent | undefined {
  const name = receiptName(receipt);
  let fallback: ReceiptLatencyTraceEvent | undefined;
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = events[i];
    if (candidate === undefined || !isStartEvent(candidate)) continue;
    fallback ??= candidate;
    if (name === undefined || receiptName(candidate) === name || stringFrom(candidate.route) === name || stringFrom(candidate.action) === name) return candidate;
  }
  return fallback;
}

/**
 * Score whether replay receipts appear before user-visible responses and inside
 * a declared latency budget. Use this for paid/economic endpoints where a 200 is
 * not enough: the trace must prove the receipt was produced promptly and before
 * the response crossed the boundary.
 */
export function scoreReceiptLatency(
  trace: string | readonly ReceiptLatencyTraceEvent[] | readonly unknown[],
  options: ReceiptLatencyOptions = {}
): ReceiptLatencyReport {
  const minScore = options.minScore ?? 1;
  const expectedReceipts = normalizeExpected(options.expectedReceipts);
  const defaultBudget = options.maxReceiptLatencyMs;
  const requireLatencyEvidence = options.requireLatencyEvidence ?? defaultBudget !== undefined;
  const parsed = parseTrace(trace);
  const issues: ReceiptLatencyIssue[] = [...parsed.issues];
  const signals: ReceiptLatencySignal[] = [parsed.ok
    ? signal("parse", true, "trace parsed without malformed JSONL lines")
    : signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`)
  ];

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain events"));
  } else {
    signals.push(signal("trace", true, `${String(parsed.events.length)} event(s) parsed`));
  }

  const responseIndexes = parsed.events.map((event, index) => ({ event, index })).filter(({ event }) => isResponseEvent(event)).map(({ index }) => index);
  const firstResponseIndex = responseIndexes[0];
  const receiptEntries = parsed.events.map((event, index) => ({ event, index })).filter(({ event }) => isReceiptEvent(event));
  const observations: ReceiptLatencyObservation[] = [];

  if (receiptEntries.length === 0) {
    issues.push({ code: "no_receipt_events", detail: "trace has no receipt events" });
    signals.push(signal("receipt_events", false, "trace must include at least one receipt event"));
  }

  const receiptsToCheck: readonly { readonly expected: ExpectedReceiptLatency; readonly entries: readonly { readonly event: ReceiptLatencyTraceEvent; readonly index: number }[] }[] = expectedReceipts.length > 0
    ? expectedReceipts.map((expected) => ({ expected, entries: receiptEntries.filter(({ event }) => namesMatch(event, expected.name)) }))
    : receiptEntries.map((entry) => ({ expected: { name: receiptName(entry.event) ?? `receipt@${String(entry.index)}` }, entries: [entry] }));

  for (const { expected, entries } of receiptsToCheck) {
    if (entries.length === 0) {
      issues.push({ code: "missing_required_receipt", detail: `missing required receipt ${expected.name}`, receipt: expected.name });
      signals.push(signal("required_receipt", false, `missing required receipt ${expected.name}`, 0, undefined, expected.name));
      continue;
    }

    const { event, index } = entries[0] as { readonly event: ReceiptLatencyTraceEvent; readonly index: number };
    if (firstResponseIndex !== undefined && index > firstResponseIndex) {
      issues.push({ code: "receipt_after_response", detail: `${expected.name} receipt appeared after response event`, index, receipt: expected.name });
      signals.push(signal("response_order", false, "receipt must be emitted before response", 0, index, expected.name));
    } else {
      signals.push(signal("response_order", true, "receipt emitted before response", 1, index, expected.name));
    }

    const budget = expected.maxLatencyMs ?? defaultBudget;
    let latency = explicitLatencyMs(event);
    if (latency === undefined) {
      const start = findPriorStart(parsed.events, event, index);
      const startTime = start === undefined ? undefined : eventTimeMs(start);
      const endTime = eventTimeMs(event);
      latency = startTime === undefined || endTime === undefined ? undefined : endTime - startTime;
    }

    if (latency !== undefined && latency < 0) {
      issues.push({ code: "invalid_latency", detail: `${expected.name} receipt has negative latency ${String(latency)}ms`, index, receipt: expected.name });
      signals.push(signal("latency", false, "receipt latency must be non-negative", 0, index, expected.name));
      observations.push({ index, receipt: expected.name, latency_ms: latency, ...(budget === undefined ? {} : { budget_ms: budget }), ...(firstResponseIndex === undefined ? {} : { response_index: firstResponseIndex }) });
      continue;
    }

    if (latency === undefined) {
      if (requireLatencyEvidence) {
        issues.push({ code: "missing_latency_evidence", detail: `${expected.name} receipt has no duration or start/end timestamp evidence`, index, receipt: expected.name });
        signals.push(signal("latency", false, "receipt must include latency evidence", 0, index, expected.name));
      }
      observations.push({ index, receipt: expected.name, ...(budget === undefined ? {} : { budget_ms: budget }), ...(firstResponseIndex === undefined ? {} : { response_index: firstResponseIndex }) });
      continue;
    }

    observations.push({ index, receipt: expected.name, latency_ms: latency, ...(budget === undefined ? {} : { budget_ms: budget }), ...(firstResponseIndex === undefined ? {} : { response_index: firstResponseIndex }) });
    if (budget !== undefined && latency > budget) {
      issues.push({ code: "receipt_latency_exceeded", detail: `${expected.name} receipt latency ${String(latency)}ms exceeds ${String(budget)}ms budget`, index, receipt: expected.name });
      signals.push(signal("latency_budget", false, `${expected.name} exceeded receipt latency budget`, 0, index, expected.name));
    } else {
      signals.push(signal("latency_budget", true, `${expected.name} receipt latency accepted`, 1, index, expected.name));
    }
  }

  const score = signals.length === 0 ? 0 : signals.reduce((sum, item) => sum + item.score, 0) / signals.length;
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    receipt_event_count: receiptEntries.length,
    expected_receipt_count: expectedReceipts.length,
    measured_receipt_count: observations.filter((observation) => observation.latency_ms !== undefined).length,
    response_event_count: responseIndexes.length,
    observations,
    issues,
    signals
  };
}
