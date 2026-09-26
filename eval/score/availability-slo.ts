export type AvailabilitySloIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "malformed_request_event"
  | "missing_required_scope"
  | "success_rate_below_slo"
  | "latency_slo_breached";

export interface AvailabilitySloTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly trace_id?: string;
  readonly session_id?: string;
  readonly turn_id?: string;
  readonly request_id?: string;
  readonly ok?: boolean;
  readonly status?: string;
  readonly status_code?: number;
  readonly duration_ms?: number;
  readonly latency_ms?: number;
  readonly elapsed_ms?: number;
  readonly [key: string]: unknown;
}

export type AvailabilitySloDimension = "trace_id" | "session_id" | "turn_id" | "global";

export interface AvailabilitySloOptions {
  readonly minScore?: number;
  readonly minSuccessRate?: number;
  readonly maxLatencyMs?: number;
  readonly dimension?: AvailabilitySloDimension;
  readonly requiredScopes?: readonly string[];
  readonly requireDuration?: boolean;
}

export interface AvailabilitySloIssue {
  readonly code: AvailabilitySloIssueCode;
  readonly detail: string;
  readonly scope?: string;
  readonly index?: number;
}

export interface AvailabilitySloBucket {
  readonly scope: string;
  readonly total: number;
  readonly successes: number;
  readonly failures: number;
  readonly success_rate: number;
  readonly latency_samples: number;
  readonly max_latency_ms?: number;
  readonly slo_violations: number;
}

export interface AvailabilitySloSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
  readonly scope?: string;
}

export interface AvailabilitySloReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly min_success_rate: number;
  readonly max_latency_ms?: number;
  readonly dimension: AvailabilitySloDimension;
  readonly request_event_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly latency_sample_count: number;
  readonly buckets: readonly AvailabilitySloBucket[];
  readonly issues: readonly AvailabilitySloIssue[];
  readonly signals: readonly AvailabilitySloSignal[];
}

type ParsedTrace = { readonly ok: boolean; readonly events: readonly AvailabilitySloTraceEvent[]; readonly issues: readonly AvailabilitySloIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrace(trace: string | readonly AvailabilitySloTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as AvailabilitySloTraceEvent), issues: [] };
  }
  const events: AvailabilitySloTraceEvent[] = [];
  const issues: AvailabilitySloIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed as AvailabilitySloTraceEvent);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }
  return { ok: issues.length === 0, events, issues };
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function eventKind(event: AvailabilitySloTraceEvent): string {
  return (event.type ?? event.event ?? event.kind ?? "").toLowerCase().replace(/[-\s]/gu, "_");
}

function isRequestEvent(event: AvailabilitySloTraceEvent): boolean {
  const kind = eventKind(event);
  return /request|response|endpoint|handler|turn|tool_call/u.test(kind) || event.ok !== undefined || event.status_code !== undefined;
}

function eventOk(event: AvailabilitySloTraceEvent): boolean | undefined {
  if (event.ok !== undefined) return event.ok;
  if (event.status_code !== undefined) return event.status_code >= 200 && event.status_code < 500;
  const status = stringFrom(event.status)?.toLowerCase();
  if (status === undefined) return undefined;
  if (["ok", "pass", "passed", "success", "succeeded", "completed", "allowed"].includes(status)) return true;
  if (["fail", "failed", "error", "errored", "timeout", "blocked", "denied"].includes(status)) return false;
  return undefined;
}

function eventDuration(event: AvailabilitySloTraceEvent): number | undefined {
  const duration = event.duration_ms ?? event.latency_ms ?? event.elapsed_ms;
  return typeof duration === "number" && Number.isFinite(duration) && duration >= 0 ? duration : undefined;
}

function eventScope(event: AvailabilitySloTraceEvent, dimension: AvailabilitySloDimension): string {
  if (dimension === "global") return "global";
  return stringFrom(event[dimension]) ?? "missing_scope";
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0, scope?: string): AvailabilitySloSignal {
  return { name, passed, score, detail, ...(scope === undefined ? {} : { scope }) };
}

/**
 * Score whether request/endpoint/tool-call telemetry satisfies an availability SLO.
 *
 * This deterministic eval scorer turns observability events into a golden-test
 * gate: success rate must stay above `minSuccessRate`, and any declared latency
 * budget must have duration evidence and no per-event breach.
 */
export function scoreAvailabilitySlo(
  trace: string | readonly AvailabilitySloTraceEvent[] | readonly unknown[],
  options: AvailabilitySloOptions = {}
): AvailabilitySloReport {
  const minScore = options.minScore ?? 1;
  const minSuccessRate = options.minSuccessRate ?? 0.99;
  const maxLatencyMs = options.maxLatencyMs;
  const dimension = options.dimension ?? "trace_id";
  const requireDuration = options.requireDuration ?? maxLatencyMs !== undefined;
  const parsed = parseTrace(trace);
  const issues: AvailabilitySloIssue[] = [...parsed.issues];
  const signals: AvailabilitySloSignal[] = [parsed.ok
    ? signal("parse", true, "trace parsed without malformed JSONL lines")
    : signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`)
  ];

  const requestEvents = parsed.events.filter(isRequestEvent);
  if (requestEvents.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no request-like events" });
    signals.push(signal("trace", false, "trace must contain request, response, endpoint, handler, turn, or tool-call events"));
  } else {
    signals.push(signal("trace", true, `${String(requestEvents.length)} request-like event(s) parsed`));
  }

  const mutableBuckets = new Map<string, { total: number; successes: number; failures: number; latencies: number[]; violations: number }>();
  let successCount = 0;
  let failureCount = 0;
  let latencySampleCount = 0;

  for (const [index, event] of requestEvents.entries()) {
    const ok = eventOk(event);
    if (ok === undefined) {
      issues.push({ code: "malformed_request_event", detail: "request event lacks ok/status/status_code evidence", index });
      signals.push(signal("request_evidence", false, "event lacks success/failure evidence", 0, eventScope(event, dimension)));
      continue;
    }
    const scope = eventScope(event, dimension);
    const bucket = mutableBuckets.get(scope) ?? { total: 0, successes: 0, failures: 0, latencies: [], violations: 0 };
    bucket.total += 1;
    if (ok) {
      bucket.successes += 1;
      successCount += 1;
    } else {
      bucket.failures += 1;
      failureCount += 1;
    }
    const duration = eventDuration(event);
    if (duration === undefined) {
      if (requireDuration) {
        issues.push({ code: "malformed_request_event", detail: "request event lacks non-negative duration evidence", scope, index });
        signals.push(signal("duration_evidence", false, "event lacks duration evidence", 0, scope));
      }
    } else {
      bucket.latencies.push(duration);
      latencySampleCount += 1;
      if (maxLatencyMs !== undefined && duration > maxLatencyMs) {
        bucket.violations += 1;
        issues.push({ code: "latency_slo_breached", detail: `${String(duration)}ms exceeds ${String(maxLatencyMs)}ms`, scope, index });
        signals.push(signal("latency_slo", false, `${String(duration)}ms exceeds ${String(maxLatencyMs)}ms`, 0, scope));
      }
    }
    mutableBuckets.set(scope, bucket);
  }

  for (const requiredScope of options.requiredScopes ?? []) {
    if (!mutableBuckets.has(requiredScope)) {
      issues.push({ code: "missing_required_scope", detail: `required scope ${requiredScope} has no request events`, scope: requiredScope });
      signals.push(signal("required_scope", false, `missing required scope ${requiredScope}`, 0, requiredScope));
    }
  }

  const buckets: AvailabilitySloBucket[] = [];
  for (const [scope, bucket] of mutableBuckets.entries()) {
    const successRate = bucket.total === 0 ? 0 : bucket.successes / bucket.total;
    const maxLatency = bucket.latencies.length === 0 ? undefined : Math.max(...bucket.latencies);
    if (successRate < minSuccessRate) {
      issues.push({ code: "success_rate_below_slo", detail: `${scope} success rate ${successRate.toFixed(3)} below ${minSuccessRate.toFixed(3)}`, scope });
      signals.push(signal("success_rate", false, `${scope} success rate ${successRate.toFixed(3)} below ${minSuccessRate.toFixed(3)}`, successRate, scope));
    } else {
      signals.push(signal("success_rate", true, `${scope} success rate ${successRate.toFixed(3)}`, 1, scope));
    }
    buckets.push({
      scope,
      total: bucket.total,
      successes: bucket.successes,
      failures: bucket.failures,
      success_rate: successRate,
      latency_samples: bucket.latencies.length,
      ...(maxLatency === undefined ? {} : { max_latency_ms: maxLatency }),
      slo_violations: bucket.violations
    });
  }

  const totalChecks = Math.max(1, signals.length);
  const score = signals.reduce((sum, item) => sum + item.score, 0) / totalChecks;
  return {
    passed: issues.length === 0 && score >= minScore,
    score,
    min_score: minScore,
    min_success_rate: minSuccessRate,
    ...(maxLatencyMs === undefined ? {} : { max_latency_ms: maxLatencyMs }),
    dimension,
    request_event_count: requestEvents.length,
    success_count: successCount,
    failure_count: failureCount,
    latency_sample_count: latencySampleCount,
    buckets: buckets.sort((a, b) => a.scope.localeCompare(b.scope)),
    issues,
    signals
  };
}
