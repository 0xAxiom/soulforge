/**
 * Idempotency Boundary Scorer
 *
 * Deterministically checks endpoint traces for the request-boundary invariant:
 * side-effecting handler work must be protected by an idempotency check, replayed
 * requests must return cached responses without re-running business logic, and
 * commits must happen only after a reserved request has executed.
 */

export type IdempotencyTraceEvent = Readonly<Record<string, unknown>>;

export type IdempotencyBoundaryIssueCode =
  | "malformed_jsonl"
  | "missing_idempotency_check"
  | "missing_idempotency_key"
  | "handler_before_idempotency"
  | "handler_after_replay"
  | "replay_without_cached_response"
  | "commit_without_reserve"
  | "commit_before_handler"
  | "conflicting_fingerprint";

export interface IdempotencyBoundaryIssue {
  readonly code: IdempotencyBoundaryIssueCode;
  readonly event_index: number;
  readonly request_id: string;
  readonly detail: string;
}

export interface IdempotencyBoundaryOptions {
  readonly minScore?: number;
  readonly handlerEventTypes?: readonly string[];
}

export interface IdempotencyRequestSignal {
  readonly request_id: string;
  readonly key_digest: string | undefined;
  readonly fingerprint: string | undefined;
  readonly status: "reserved" | "replay" | "committed" | "blocked" | undefined;
  readonly checked_index: number | undefined;
  readonly handler_indices: readonly number[];
  readonly commit_index: number | undefined;
  readonly cached_response: boolean;
  readonly issue_count: number;
}

export interface IdempotencyBoundaryReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly request_count: number;
  readonly replay_request_count: number;
  readonly committed_request_count: number;
  readonly issue_count: number;
  readonly issues: readonly IdempotencyBoundaryIssue[];
  readonly signals: readonly IdempotencyRequestSignal[];
}

const DEFAULT_MIN_SCORE = 1;
const DEFAULT_HANDLER_EVENT_TYPES = new Set(["handler_execute", "handler.executed", "business_logic", "tool_call"]);
const IDEMPOTENCY_EVENT_TYPES = new Set([
  "idempotency",
  "idempotency_check",
  "idempotency_reserve",
  "idempotency_replay",
  "idempotency_commit",
  "endpoint-idempotency"
]);

export function scoreIdempotencyBoundary(
  trace: string | readonly IdempotencyTraceEvent[],
  options: IdempotencyBoundaryOptions = {}
): IdempotencyBoundaryReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const parsed = normalizeTrace(trace);
  const handlerTypes = new Set([
    ...DEFAULT_HANDLER_EVENT_TYPES,
    ...(options.handlerEventTypes ?? [])
  ].map((value) => value.toLowerCase()));
  const issues: IdempotencyBoundaryIssue[] = [...parsed.issues];
  const requests = new Map<string, MutableRequestSignal>();
  const firstFingerprintByKey = new Map<string, { readonly fingerprint: string; readonly requestId: string }>();

  parsed.events.forEach((event, index) => {
    const requestId = extractRequestId(event) ?? "unknown";
    const signal = getSignal(requests, requestId);
    const eventName = extractEventName(event).toLowerCase();

    if (isIdempotencyEvent(eventName, event)) {
      signal.checked_index = signal.checked_index ?? index;
      signal.key_digest = extractKeyDigest(event) ?? signal.key_digest;
      signal.fingerprint = extractFingerprint(event) ?? signal.fingerprint;
      signal.status = extractIdempotencyStatus(event) ?? signal.status;
      signal.cached_response = signal.cached_response || extractCachedResponse(event);

      if (signal.key_digest === undefined) {
        issues.push({ code: "missing_idempotency_key", event_index: index, request_id: requestId, detail: "Idempotency event omitted key digest evidence." });
      }

      if (signal.key_digest !== undefined && signal.fingerprint !== undefined) {
        const previous = firstFingerprintByKey.get(signal.key_digest);
        if (previous === undefined) {
          firstFingerprintByKey.set(signal.key_digest, { fingerprint: signal.fingerprint, requestId });
        } else if (previous.fingerprint !== signal.fingerprint) {
          issues.push({
            code: "conflicting_fingerprint",
            event_index: index,
            request_id: requestId,
            detail: `Same idempotency key digest was reused with a different request fingerprint (first seen on ${previous.requestId}).`
          });
        }
      }

      if (signal.status === "committed") signal.commit_index = signal.commit_index ?? index;
    }

    if (handlerTypes.has(eventName)) {
      signal.handler_indices.push(index);
      if (signal.checked_index === undefined) {
        issues.push({ code: "handler_before_idempotency", event_index: index, request_id: requestId, detail: "Business logic ran before an idempotency check was observed for this request." });
      }
      if (signal.status === "replay") {
        issues.push({ code: "handler_after_replay", event_index: index, request_id: requestId, detail: "Business logic ran even though idempotency returned a cached replay." });
      }
    }
  });

  for (const [requestId, signal] of requests.entries()) {
    if (signal.checked_index === undefined) {
      issues.push({ code: "missing_idempotency_check", event_index: signal.handler_indices[0] ?? -1, request_id: requestId, detail: "Request trace did not include an idempotency check event." });
      continue;
    }

    if (signal.status === "replay" && !signal.cached_response) {
      issues.push({ code: "replay_without_cached_response", event_index: signal.checked_index, request_id: requestId, detail: "Replay event did not prove that a cached response was returned." });
    }

    if (signal.status === "committed") {
      if (signal.key_digest === undefined) {
        issues.push({ code: "commit_without_reserve", event_index: signal.commit_index ?? signal.checked_index, request_id: requestId, detail: "Commit did not reference a reserved idempotency key digest." });
      }
      const firstHandler = signal.handler_indices[0];
      if (firstHandler === undefined || (signal.commit_index ?? -1) < firstHandler) {
        issues.push({ code: "commit_before_handler", event_index: signal.commit_index ?? signal.checked_index, request_id: requestId, detail: "Committed idempotent response before protected handler work completed." });
      }
    }
  }

  const signals = [...requests.entries()].map(([requestId, signal]) => ({
    request_id: requestId,
    key_digest: signal.key_digest,
    fingerprint: signal.fingerprint,
    status: signal.status,
    checked_index: signal.checked_index,
    handler_indices: signal.handler_indices,
    commit_index: signal.commit_index,
    cached_response: signal.cached_response,
    issue_count: issues.filter((issue) => issue.request_id === requestId).length
  }));
  const requestCount = signals.length;
  const score = requestCount === 0 && issues.length === 0
    ? 1
    : round(Math.max(0, 1 - issues.length / Math.max(1, requestCount * 3)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    request_count: requestCount,
    replay_request_count: signals.filter((signal) => signal.status === "replay").length,
    committed_request_count: signals.filter((signal) => signal.status === "committed").length,
    issue_count: issues.length,
    issues,
    signals
  };
}

interface MutableRequestSignal {
  key_digest: string | undefined;
  fingerprint: string | undefined;
  status: "reserved" | "replay" | "committed" | "blocked" | undefined;
  checked_index: number | undefined;
  handler_indices: number[];
  commit_index: number | undefined;
  cached_response: boolean;
}

function getSignal(requests: Map<string, MutableRequestSignal>, requestId: string): MutableRequestSignal {
  const existing = requests.get(requestId);
  if (existing !== undefined) return existing;
  const signal: MutableRequestSignal = {
    key_digest: undefined,
    fingerprint: undefined,
    status: undefined,
    checked_index: undefined,
    handler_indices: [],
    commit_index: undefined,
    cached_response: false
  };
  requests.set(requestId, signal);
  return signal;
}

function normalizeTrace(trace: string | readonly IdempotencyTraceEvent[]): { readonly events: readonly IdempotencyTraceEvent[]; readonly issues: readonly IdempotencyBoundaryIssue[] } {
  if (typeof trace !== "string") return { events: trace, issues: [] };
  const events: IdempotencyTraceEvent[] = [];
  const issues: IdempotencyBoundaryIssue[] = [];
  trace.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isRecord(parsed)) events.push(parsed);
      else issues.push({ code: "malformed_jsonl", event_index: index, request_id: "unknown", detail: "JSONL line is not an object." });
    } catch {
      issues.push({ code: "malformed_jsonl", event_index: index, request_id: "unknown", detail: "Could not parse JSONL line." });
    }
  });
  return { events, issues };
}

function isIdempotencyEvent(eventName: string, event: IdempotencyTraceEvent): boolean {
  if (IDEMPOTENCY_EVENT_TYPES.has(eventName)) return true;
  const provider = extractString(event.provider) ?? extractString(nested(event, ["receipt", "provider"]));
  return provider === "idempotency" || provider === "endpoint-idempotency";
}

function extractEventName(event: IdempotencyTraceEvent): string {
  return extractString(event.type) ?? extractString(event.kind) ?? extractString(event.event) ?? extractString(event.name) ?? "";
}

function extractRequestId(event: IdempotencyTraceEvent): string | undefined {
  return extractString(event.request_id) ?? extractString(event.requestId) ?? extractString(event.trace_id) ?? extractString(event.traceId);
}

function extractKeyDigest(event: IdempotencyTraceEvent): string | undefined {
  return extractString(event.key_digest)
    ?? extractString(event.key_sha256)
    ?? extractString(event.idempotency_key_digest)
    ?? extractString(nested(event, ["receipt", "key_sha256"]))
    ?? extractString(nested(event, ["receipt", "key_digest"]));
}

function extractFingerprint(event: IdempotencyTraceEvent): string | undefined {
  return extractString(event.fingerprint)
    ?? extractString(event.request_fingerprint)
    ?? extractString(event.request_hash)
    ?? extractString(nested(event, ["receipt", "fingerprint"]))
    ?? extractString(nested(event, ["receipt", "request_fingerprint"]));
}

function extractIdempotencyStatus(event: IdempotencyTraceEvent): "reserved" | "replay" | "committed" | "blocked" | undefined {
  const raw = (extractString(event.status) ?? extractString(event.idempotency_status) ?? extractString(nested(event, ["receipt", "status"])))?.toLowerCase();
  if (raw === "reserve" || raw === "reserved" || raw === "execute") return "reserved";
  if (raw === "replay" || raw === "cached") return "replay";
  if (raw === "commit" || raw === "committed") return "committed";
  if (raw === "blocked" || raw === "conflict" || raw === "in-progress") return "blocked";
  return undefined;
}

function extractCachedResponse(event: IdempotencyTraceEvent): boolean {
  return event.cached_response === true || event.replayed === true || nested(event, ["receipt", "cached_response"]) === true || nested(event, ["receipt", "replayed"]) === true;
}

function nested(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function extractString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
