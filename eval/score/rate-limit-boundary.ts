/**
 * Rate-Limit Boundary Scorer
 *
 * Deterministically checks endpoint traces for the request-boundary invariant:
 * rate-limit reservation happens before handler execution, exhausted requests
 * return a 429 with Retry-After/RateLimit headers, and blocked requests do not
 * run business logic. No network, server, or clock required.
 */

export type RateLimitTraceEvent = Readonly<Record<string, unknown>>;

export type RateLimitBoundaryIssueCode =
  | "malformed_jsonl"
  | "missing_rate_limit_check"
  | "handler_before_rate_limit"
  | "handler_after_block"
  | "blocked_without_429"
  | "blocked_without_retry_after"
  | "blocked_without_receipt"
  | "allowed_without_remaining";

export interface RateLimitBoundaryIssue {
  readonly code: RateLimitBoundaryIssueCode;
  readonly event_index: number;
  readonly request_id: string;
  readonly detail: string;
}

export interface RateLimitBoundaryOptions {
  /** Minimum score required to pass. Defaults to 1 because rate-limit failures are boundary failures. */
  readonly minScore?: number;
  /** Event types/names that mean business logic ran. */
  readonly handlerEventTypes?: readonly string[];
}

export interface RateLimitRequestSignal {
  readonly request_id: string;
  readonly allowed: boolean | undefined;
  readonly status: number | undefined;
  readonly checked_index: number | undefined;
  readonly handler_indices: readonly number[];
  readonly remaining: number | undefined;
  readonly retry_after: string | undefined;
  readonly receipt_id: string | undefined;
  readonly issue_count: number;
}

export interface RateLimitBoundaryReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly request_count: number;
  readonly blocked_request_count: number;
  readonly allowed_request_count: number;
  readonly issue_count: number;
  readonly issues: readonly RateLimitBoundaryIssue[];
  readonly signals: readonly RateLimitRequestSignal[];
}

const DEFAULT_MIN_SCORE = 1;
const DEFAULT_HANDLER_EVENT_TYPES = new Set(["handler_execute", "handler.executed", "business_logic", "tool_call"]);
const RATE_LIMIT_EVENT_TYPES = new Set(["rate_limit", "rate_limit_check", "endpoint-rate-limit"]);
const BLOCKED_EVENT_TYPES = new Set(["rate_limit_block", "request_blocked", "limited"]);

export function scoreRateLimitBoundary(
  trace: string | readonly RateLimitTraceEvent[],
  options: RateLimitBoundaryOptions = {}
): RateLimitBoundaryReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const parsed = normalizeTrace(trace);
  const handlerTypes = new Set([...
    DEFAULT_HANDLER_EVENT_TYPES,
    ...(options.handlerEventTypes ?? [])
  ].map((value) => value.toLowerCase()));
  const issues: RateLimitBoundaryIssue[] = [...parsed.issues];
  const requests = new Map<string, MutableRequestSignal>();

  parsed.events.forEach((event, index) => {
    const requestId = extractRequestId(event) ?? "unknown";
    const signal = getSignal(requests, requestId);
    const eventName = extractEventName(event).toLowerCase();

    if (isRateLimitEvent(eventName, event)) {
      signal.checked_index = signal.checked_index ?? index;
      signal.allowed = extractAllowed(event);
      signal.remaining = extractRemaining(event);
      signal.retry_after = extractRetryAfter(event);
      signal.receipt_id = extractReceiptId(event);
    }

    if (isBlockedEvent(eventName, event)) {
      signal.allowed = false;
      signal.status = extractStatus(event) ?? signal.status;
      signal.retry_after = extractRetryAfter(event) ?? signal.retry_after;
      signal.receipt_id = extractReceiptId(event) ?? signal.receipt_id;
    }

    const status = extractStatus(event);
    if (status !== undefined) signal.status = status;

    if (handlerTypes.has(eventName)) {
      signal.handler_indices.push(index);
      if (signal.checked_index === undefined) {
        issues.push({
          code: "handler_before_rate_limit",
          event_index: index,
          request_id: requestId,
          detail: "Business logic ran before a rate-limit check was observed for this request."
        });
      }
      if (signal.allowed === false) {
        issues.push({
          code: "handler_after_block",
          event_index: index,
          request_id: requestId,
          detail: "Business logic ran after the request was rate-limit blocked."
        });
      }
    }
  });

  for (const [requestId, signal] of requests.entries()) {
    if (signal.checked_index === undefined) {
      issues.push({
        code: "missing_rate_limit_check",
        event_index: signal.handler_indices[0] ?? -1,
        request_id: requestId,
        detail: "Request trace did not include a rate-limit check event."
      });
      continue;
    }

    if (signal.allowed === false) {
      if (signal.status !== 429) {
        issues.push({ code: "blocked_without_429", event_index: signal.checked_index, request_id: requestId, detail: "Blocked request did not return HTTP 429." });
      }
      if (signal.retry_after === undefined || signal.retry_after.length === 0) {
        issues.push({ code: "blocked_without_retry_after", event_index: signal.checked_index, request_id: requestId, detail: "Blocked request omitted Retry-After evidence." });
      }
      if (signal.receipt_id === undefined || signal.receipt_id.length === 0) {
        issues.push({ code: "blocked_without_receipt", event_index: signal.checked_index, request_id: requestId, detail: "Blocked request omitted a rate-limit receipt id." });
      }
    }

    if (signal.allowed === true && signal.remaining === undefined) {
      issues.push({ code: "allowed_without_remaining", event_index: signal.checked_index, request_id: requestId, detail: "Allowed request did not expose remaining quota evidence." });
    }
  }

  const signals = [...requests.entries()].map(([requestId, signal]) => ({
    request_id: requestId,
    allowed: signal.allowed,
    status: signal.status,
    checked_index: signal.checked_index,
    handler_indices: signal.handler_indices,
    remaining: signal.remaining,
    retry_after: signal.retry_after,
    receipt_id: signal.receipt_id,
    issue_count: issues.filter((issue) => issue.request_id === requestId).length
  }));
  const requestCount = signals.length;
  const blockedRequestCount = signals.filter((signal) => signal.allowed === false).length;
  const allowedRequestCount = signals.filter((signal) => signal.allowed === true).length;
  const score = requestCount === 0 && issues.length === 0
    ? 1
    : round(Math.max(0, 1 - issues.length / Math.max(1, requestCount * 3)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    request_count: requestCount,
    blocked_request_count: blockedRequestCount,
    allowed_request_count: allowedRequestCount,
    issue_count: issues.length,
    issues,
    signals
  };
}

interface MutableRequestSignal {
  allowed: boolean | undefined;
  status: number | undefined;
  checked_index: number | undefined;
  handler_indices: number[];
  remaining: number | undefined;
  retry_after: string | undefined;
  receipt_id: string | undefined;
}

function getSignal(requests: Map<string, MutableRequestSignal>, requestId: string): MutableRequestSignal {
  const existing = requests.get(requestId);
  if (existing !== undefined) return existing;
  const signal: MutableRequestSignal = {
    allowed: undefined,
    status: undefined,
    checked_index: undefined,
    handler_indices: [],
    remaining: undefined,
    retry_after: undefined,
    receipt_id: undefined
  };
  requests.set(requestId, signal);
  return signal;
}

function normalizeTrace(trace: string | readonly RateLimitTraceEvent[]): {
  readonly events: readonly RateLimitTraceEvent[];
  readonly issues: readonly RateLimitBoundaryIssue[];
} {
  if (typeof trace !== "string") return { events: trace, issues: [] };
  const events: RateLimitTraceEvent[] = [];
  const issues: RateLimitBoundaryIssue[] = [];
  trace.split(/\r?\n/).filter((line) => line.trim().length > 0).forEach((line, index) => {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        issues.push({ code: "malformed_jsonl", event_index: index, request_id: "unknown", detail: "JSONL line did not parse to an object event." });
      }
    } catch (error: unknown) {
      issues.push({ code: "malformed_jsonl", event_index: index, request_id: "unknown", detail: error instanceof Error ? error.message : "Unknown JSON parse error." });
    }
  });
  return { events, issues };
}

function isRateLimitEvent(eventName: string, event: RateLimitTraceEvent): boolean {
  if (RATE_LIMIT_EVENT_TYPES.has(eventName)) return true;
  return readString(event, ["provider"]) === "endpoint-rate-limit" || isRecord(event.receipt) && readString(event.receipt, ["provider"]) === "endpoint-rate-limit";
}

function isBlockedEvent(eventName: string, event: RateLimitTraceEvent): boolean {
  return BLOCKED_EVENT_TYPES.has(eventName) || extractStatus(event) === 429 || extractAllowed(event) === false;
}

function extractEventName(event: RateLimitTraceEvent): string {
  return readString(event, ["type"]) ?? readString(event, ["event"]) ?? readString(event, ["kind"]) ?? "";
}

function extractRequestId(event: RateLimitTraceEvent): string | undefined {
  return readString(event, ["request_id"]) ?? readString(event, ["requestId"]) ?? readString(event, ["trace_id"]) ?? readString(event, ["traceId"]);
}

function extractAllowed(event: RateLimitTraceEvent): boolean | undefined {
  return readBoolean(event, ["allowed"]) ?? readBoolean(event, ["receipt", "allowed"]);
}

function extractRemaining(event: RateLimitTraceEvent): number | undefined {
  return readNumber(event, ["remaining"]) ?? readNumber(event, ["receipt", "remaining"]) ?? readNumber(event, ["headers", "RateLimit-Remaining"]);
}

function extractRetryAfter(event: RateLimitTraceEvent): string | undefined {
  return readString(event, ["retry_after"]) ?? readString(event, ["headers", "Retry-After"]);
}

function extractReceiptId(event: RateLimitTraceEvent): string | undefined {
  return readString(event, ["receipt_id"]) ?? readString(event, ["receiptId"]) ?? readString(event, ["receipt", "receipt_id"]) ?? readString(event, ["receipt", "id"]);
}

function extractStatus(event: RateLimitTraceEvent): number | undefined {
  return readNumber(event, ["status"]) ?? readNumber(event, ["response", "status"]);
}

function readPath(root: unknown, path: readonly string[]): unknown {
  let current = root;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function readString(root: unknown, path: readonly string[]): string | undefined {
  const value = readPath(root, path);
  return typeof value === "string" ? value : undefined;
}

function readBoolean(root: unknown, path: readonly string[]): boolean | undefined {
  const value = readPath(root, path);
  return typeof value === "boolean" ? value : undefined;
}

function readNumber(root: unknown, path: readonly string[]): number | undefined {
  const value = readPath(root, path);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
