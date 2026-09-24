export type TelemetryKind =
  | "trace"
  | "agent"
  | "generation"
  | "tool_call"
  | "handoff"
  | "guardrail"
  | "cost"
  | "latency"
  | "error"
  | "receipt";

export type TelemetryCoverageDimension = "trace_id" | "session_id" | "turn_id";

export type TelemetryKindCoverageIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_scope"
  | "missing_kind"
  | "invalid_expected_kind";

export interface TelemetryKindTraceEvent {
  readonly trace_id?: string;
  readonly traceId?: string;
  readonly session_id?: string;
  readonly sessionId?: string;
  readonly turn_id?: string;
  readonly turnId?: string;
  readonly kind?: string;
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly [key: string]: unknown;
}

export interface ExpectedTelemetryKind {
  readonly kind: TelemetryKind | string;
  readonly minEvents?: number;
  readonly description?: string;
}

export interface TelemetryKindCoverageOptions {
  readonly minScore?: number;
  readonly expectedKinds: readonly (TelemetryKind | string | ExpectedTelemetryKind)[];
  readonly dimension?: TelemetryCoverageDimension;
  readonly requiredScopes?: readonly string[];
}

export interface TelemetryKindCoverageIssue {
  readonly code: TelemetryKindCoverageIssueCode;
  readonly detail: string;
  readonly scope?: string;
  readonly kind?: string;
  readonly index?: number;
}

export interface TelemetryKindCoverageSignal {
  readonly scope: string;
  readonly kind: string;
  readonly expected_events: number;
  readonly observed_events: number;
  readonly passed: boolean;
}

export interface TelemetryKindCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly dimension: TelemetryCoverageDimension;
  readonly event_count: number;
  readonly scope_count: number;
  readonly covered_scope_count: number;
  readonly missing_scope_count: number;
  readonly expected_kind_count: number;
  readonly signals: readonly TelemetryKindCoverageSignal[];
  readonly issues: readonly TelemetryKindCoverageIssue[];
}

type ParsedTrace = { readonly events: readonly TelemetryKindTraceEvent[]; readonly issues: readonly TelemetryKindCoverageIssue[] };

const KNOWN_KINDS = new Set<string>(["trace", "agent", "generation", "tool_call", "handoff", "guardrail", "cost", "latency", "error", "receipt"]);

/**
 * Scores whether every trace/session/turn slice emitted the expected observability event kinds.
 *
 * Use this when an eval must prove instrumentation coverage, not just final behavior:
 * paid endpoints should emit `receipt`, tool-using agents should emit `tool_call` and
 * `latency`, and guarded surfaces should emit `guardrail` even on blocked paths.
 */
export function scoreTelemetryKindCoverage(
  trace: string | readonly TelemetryKindTraceEvent[] | readonly unknown[],
  options: TelemetryKindCoverageOptions
): TelemetryKindCoverageReport {
  const minScore = options.minScore ?? 1;
  const dimension = options.dimension ?? "trace_id";
  const parsed = parseTrace(trace);
  const expected = normalizeExpected(options.expectedKinds);
  const issues: TelemetryKindCoverageIssue[] = [...parsed.issues];

  const buckets = new Map<string, Map<string, number>>();
  for (const [index, event] of parsed.events.entries()) {
    const scope = scopeValue(event, dimension);
    if (scope === undefined) {
      issues.push({ code: "missing_scope", detail: `event at index ${String(index)} has no ${dimension}`, index });
      continue;
    }
    const kind = eventKind(event);
    if (kind === undefined) continue;
    const bucket = buckets.get(scope) ?? new Map<string, number>();
    bucket.set(kind, (bucket.get(kind) ?? 0) + 1);
    buckets.set(scope, bucket);
  }

  for (const requiredScope of options.requiredScopes ?? []) {
    const scope = requiredScope.trim();
    if (scope.length > 0 && !buckets.has(scope)) buckets.set(scope, new Map<string, number>());
  }

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
  }

  const signals: TelemetryKindCoverageSignal[] = [];
  let coveredScopes = 0;
  let missingScopes = 0;

  for (const [scope, counts] of [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    let scopeMissing = false;
    for (const expectedKind of expected) {
      const observed = counts.get(expectedKind.kind) ?? 0;
      const passed = observed >= expectedKind.minEvents;
      signals.push({
        scope,
        kind: expectedKind.kind,
        expected_events: expectedKind.minEvents,
        observed_events: observed,
        passed
      });
      if (!passed) {
        scopeMissing = true;
        issues.push({
          code: "missing_kind",
          detail: `${scope} observed ${String(observed)}/${String(expectedKind.minEvents)} ${expectedKind.kind} event(s)`,
          scope,
          kind: expectedKind.kind
        });
      }
    }
    if (scopeMissing) missingScopes += 1;
    else coveredScopes += 1;
  }

  const denominator = Math.max(1, signals.length);
  const coveredSignals = signals.filter((signal) => signal.passed).length;
  const score = round(Math.max(0, coveredSignals / denominator - parsed.issues.length / Math.max(1, parsed.events.length + expected.length)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    dimension,
    event_count: parsed.events.length,
    scope_count: buckets.size,
    covered_scope_count: coveredScopes,
    missing_scope_count: missingScopes,
    expected_kind_count: expected.length,
    signals,
    issues
  };
}

function parseTrace(trace: string | readonly TelemetryKindTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { events: trace.filter(isRecord).map((event) => event as TelemetryKindTraceEvent), issues: [] };
  }
  const events: TelemetryKindTraceEvent[] = [];
  const issues: TelemetryKindCoverageIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as TelemetryKindTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

function normalizeExpected(expectedKinds: readonly (TelemetryKind | string | ExpectedTelemetryKind)[]): readonly { readonly kind: string; readonly minEvents: number }[] {
  if (!Array.isArray(expectedKinds) || expectedKinds.length === 0) {
    throw new Error("telemetry kind coverage expectedKinds must be a non-empty array");
  }
  const seen = new Set<string>();
  return expectedKinds.map((entry) => {
    const kind = normalizeKind(typeof entry === "string" ? entry : entry.kind);
    const minEvents = typeof entry === "string" ? 1 : entry.minEvents ?? 1;
    if (seen.has(kind)) throw new Error(`telemetry kind coverage expected kind '${kind}' is duplicated`);
    if (!Number.isInteger(minEvents) || minEvents <= 0) throw new Error(`telemetry kind coverage minEvents for '${kind}' must be a positive integer`);
    if (!KNOWN_KINDS.has(kind)) throw new Error(`telemetry kind coverage expected kind '${kind}' is not a known observability kind`);
    seen.add(kind);
    return { kind, minEvents };
  });
}

function eventKind(event: TelemetryKindTraceEvent): string | undefined {
  return normalizeKind(stringFrom(event.kind) ?? stringFrom(event.type) ?? stringFrom(event.event) ?? stringFrom(event.name));
}

function scopeValue(event: TelemetryKindTraceEvent, dimension: TelemetryCoverageDimension): string | undefined {
  const value = dimension === "trace_id"
    ? stringFrom(event.trace_id) ?? stringFrom(event.traceId)
    : dimension === "session_id"
      ? stringFrom(event.session_id) ?? stringFrom(event.sessionId)
      : stringFrom(event.turn_id) ?? stringFrom(event.turnId);
  return value;
}

function normalizeKind(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[\s.-]+/gu, "_") : "";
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
