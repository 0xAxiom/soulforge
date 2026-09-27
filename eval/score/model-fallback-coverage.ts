export type ModelFallbackCoverageIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_route_field"
  | "missing_reason"
  | "missing_receipt"
  | "missing_recovery"
  | "unexpected_route"
  | "missing_expected_route";

export interface ModelFallbackTraceEvent {
  readonly trace_id?: string;
  readonly traceId?: string;
  readonly kind?: string;
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly source_model?: string;
  readonly sourceModel?: string;
  readonly from_model?: string;
  readonly fromModel?: string;
  readonly model?: string;
  readonly target_model?: string;
  readonly targetModel?: string;
  readonly to_model?: string;
  readonly toModel?: string;
  readonly fallback_model?: string;
  readonly fallbackModel?: string;
  readonly reason?: string;
  readonly error?: string;
  readonly receipt_id?: string;
  readonly receiptId?: string;
  readonly recovered?: boolean;
  readonly ok?: boolean;
  readonly success?: boolean;
  readonly status?: string;
  readonly [key: string]: unknown;
}

export interface ExpectedModelFallbackRoute {
  readonly source: string;
  readonly target: string;
  readonly minEvents?: number;
  readonly description?: string;
}

export interface ModelFallbackCoverageOptions {
  readonly minScore?: number;
  readonly expectedRoutes?: readonly (string | ExpectedModelFallbackRoute)[];
  readonly requireReason?: boolean;
  readonly requireReceipt?: boolean;
  readonly requireRecovery?: boolean;
  readonly allowUnexpectedRoutes?: boolean;
}

export interface ModelFallbackCoverageIssue {
  readonly code: ModelFallbackCoverageIssueCode;
  readonly detail: string;
  readonly index?: number;
  readonly route?: string;
}

export interface ModelFallbackCoverageSignal {
  readonly route: string;
  readonly observed_events: number;
  readonly expected_events: number;
  readonly recovered_events: number;
  readonly passed: boolean;
}

export interface ModelFallbackCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly fallback_event_count: number;
  readonly recovered_event_count: number;
  readonly expected_route_count: number;
  readonly covered_route_count: number;
  readonly unexpected_route_count: number;
  readonly signals: readonly ModelFallbackCoverageSignal[];
  readonly issues: readonly ModelFallbackCoverageIssue[];
}

type ParsedTrace = { readonly events: readonly ModelFallbackTraceEvent[]; readonly issues: readonly ModelFallbackCoverageIssue[] };
type NormalizedRoute = { readonly source: string; readonly target: string; readonly route: string; readonly minEvents: number };

/**
 * Scores whether model fallback telemetry is replayable and recovered.
 *
 * A fallback event must identify source and target models. By default it must also
 * carry a reason, receipt id, and recovery evidence, so provider failover does not
 * become invisible best-effort behavior during eval replay.
 */
export function scoreModelFallbackCoverage(
  trace: string | readonly ModelFallbackTraceEvent[] | readonly unknown[],
  options: ModelFallbackCoverageOptions = {}
): ModelFallbackCoverageReport {
  const minScore = options.minScore ?? 1;
  const requireReason = options.requireReason ?? true;
  const requireReceipt = options.requireReceipt ?? true;
  const requireRecovery = options.requireRecovery ?? true;
  const allowUnexpectedRoutes = options.allowUnexpectedRoutes ?? true;
  const expectedRoutes = normalizeExpectedRoutes(options.expectedRoutes ?? []);
  const parsed = parseTrace(trace);
  const issues: ModelFallbackCoverageIssue[] = [...parsed.issues];
  const fallbackEvents = parsed.events
    .map((event, index) => ({ event, index, route: routeFrom(event) }))
    .filter((entry) => isFallbackEvent(entry.event) || entry.route !== undefined);

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
  }

  const routeCounts = new Map<string, { observed: number; recovered: number }>();
  let unexpectedRoutes = 0;
  const expectedRouteNames = new Set(expectedRoutes.map((route) => route.route));

  for (const { event, index, route } of fallbackEvents) {
    if (route === undefined) {
      issues.push({ code: "missing_route_field", detail: `fallback event at index ${String(index)} has no source/target model`, index });
      continue;
    }
    if (!allowUnexpectedRoutes && expectedRouteNames.size > 0 && !expectedRouteNames.has(route.route)) {
      unexpectedRoutes += 1;
      issues.push({ code: "unexpected_route", detail: `fallback route ${route.route} was not expected`, index, route: route.route });
    }
    if (requireReason && !hasText(event.reason) && !hasText(event.error)) {
      issues.push({ code: "missing_reason", detail: `fallback route ${route.route} has no reason/error`, index, route: route.route });
    }
    if (requireReceipt && !hasText(event.receipt_id) && !hasText(event.receiptId)) {
      issues.push({ code: "missing_receipt", detail: `fallback route ${route.route} has no receipt id`, index, route: route.route });
    }
    const recovered = eventRecovered(event);
    if (requireRecovery && !recovered) {
      issues.push({ code: "missing_recovery", detail: `fallback route ${route.route} has no recovery success evidence`, index, route: route.route });
    }
    const current = routeCounts.get(route.route) ?? { observed: 0, recovered: 0 };
    routeCounts.set(route.route, { observed: current.observed + 1, recovered: current.recovered + (recovered ? 1 : 0) });
  }

  const signals: ModelFallbackCoverageSignal[] = [];
  for (const expected of expectedRoutes) {
    const counts = routeCounts.get(expected.route) ?? { observed: 0, recovered: 0 };
    const passed = counts.observed >= expected.minEvents && (!requireRecovery || counts.recovered >= expected.minEvents);
    signals.push({
      route: expected.route,
      observed_events: counts.observed,
      expected_events: expected.minEvents,
      recovered_events: counts.recovered,
      passed
    });
    if (!passed) {
      issues.push({
        code: "missing_expected_route",
        detail: `${expected.route} observed ${String(counts.observed)}/${String(expected.minEvents)} fallback event(s)`,
        route: expected.route
      });
    }
  }

  const structuralChecks = fallbackEvents.length * ((requireReason ? 1 : 0) + (requireReceipt ? 1 : 0) + (requireRecovery ? 1 : 0) + 1);
  const structuralFailures = issues.filter((issue) => issue.code !== "empty_trace" && issue.code !== "missing_expected_route").length;
  const structuralScore = structuralChecks === 0 ? (expectedRoutes.length === 0 ? 1 : 0) : Math.max(0, 1 - structuralFailures / structuralChecks);
  const expectedScore = signals.length === 0 ? 1 : signals.filter((signal) => signal.passed).length / signals.length;
  const score = round(Math.min(structuralScore, expectedScore));
  const recoveredCount = [...routeCounts.values()].reduce((sum, counts) => sum + counts.recovered, 0);

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    fallback_event_count: fallbackEvents.length,
    recovered_event_count: recoveredCount,
    expected_route_count: expectedRoutes.length,
    covered_route_count: signals.filter((signal) => signal.passed).length,
    unexpected_route_count: unexpectedRoutes,
    signals,
    issues
  };
}

function parseTrace(trace: string | readonly ModelFallbackTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { events: trace.filter(isRecord).map((event) => event as ModelFallbackTraceEvent), issues: [] };
  }
  const events: ModelFallbackTraceEvent[] = [];
  const issues: ModelFallbackCoverageIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as ModelFallbackTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

function normalizeExpectedRoutes(routes: readonly (string | ExpectedModelFallbackRoute)[]): readonly NormalizedRoute[] {
  const seen = new Set<string>();
  return routes.map((entry) => {
    const source = typeof entry === "string" ? entry.split("->")[0]?.trim() ?? "" : entry.source.trim();
    const target = typeof entry === "string" ? entry.split("->")[1]?.trim() ?? "" : entry.target.trim();
    if (source.length === 0 || target.length === 0) throw new Error("model fallback expected routes must include source and target models");
    const route = `${source}->${target}`;
    const minEvents = typeof entry === "string" ? 1 : entry.minEvents ?? 1;
    if (seen.has(route)) throw new Error(`model fallback expected route '${route}' is duplicated`);
    if (!Number.isInteger(minEvents) || minEvents <= 0) throw new Error(`model fallback minEvents for '${route}' must be a positive integer`);
    seen.add(route);
    return { source, target, route, minEvents };
  });
}

function isFallbackEvent(event: ModelFallbackTraceEvent): boolean {
  const tag = normalizeTag(event.kind) ?? normalizeTag(event.type) ?? normalizeTag(event.event) ?? normalizeTag(event.name);
  return tag !== undefined && (tag.includes("fallback") || tag.includes("model_failover") || tag.includes("provider_failover"));
}

function routeFrom(event: ModelFallbackTraceEvent): NormalizedRoute | undefined {
  const source = textFrom(event.source_model) ?? textFrom(event.sourceModel) ?? textFrom(event.from_model) ?? textFrom(event.fromModel) ?? textFrom(event.model);
  const target = textFrom(event.target_model) ?? textFrom(event.targetModel) ?? textFrom(event.to_model) ?? textFrom(event.toModel) ?? textFrom(event.fallback_model) ?? textFrom(event.fallbackModel);
  if (source === undefined || target === undefined) return undefined;
  return { source, target, route: `${source}->${target}`, minEvents: 1 };
}

function eventRecovered(event: ModelFallbackTraceEvent): boolean {
  if (event.recovered === true || event.ok === true || event.success === true) return true;
  const status = textFrom(event.status)?.toLowerCase();
  return status === "recovered" || status === "success" || status === "ok";
}

function hasText(value: unknown): boolean {
  return textFrom(value) !== undefined;
}

function textFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeTag(value: unknown): string | undefined {
  const text = textFrom(value);
  return text === undefined ? undefined : text.toLowerCase().replace(/[\s.-]+/gu, "_");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
