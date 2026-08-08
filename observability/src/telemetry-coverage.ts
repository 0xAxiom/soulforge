import type { ObservationEvent, ObservationKind } from "./types.js";

export type TelemetryCoverageDimension = "trace_id" | "session_id";
export type TelemetryCoverageStatus = "covered" | "missing";

export interface ExpectedTelemetryKind {
  readonly kind: ObservationKind;
  readonly minEvents?: number | undefined;
  readonly description?: string | undefined;
}

export interface TelemetryCoverageOptions {
  readonly dimension?: TelemetryCoverageDimension | undefined;
  readonly limit?: number | undefined;
  readonly includeEmptyScopes?: readonly string[] | undefined;
}

export interface TelemetryKindCoverage {
  readonly kind: ObservationKind;
  readonly status: TelemetryCoverageStatus;
  readonly expected_events: number;
  readonly observed_events: number;
  readonly description?: string | undefined;
}

export interface TelemetryCoverageBucket {
  readonly scope: string;
  readonly status: TelemetryCoverageStatus;
  readonly total_events: number;
  readonly missing_kind_count: number;
  readonly kinds: readonly TelemetryKindCoverage[];
}

export interface TelemetryCoverageReport {
  readonly dimension: TelemetryCoverageDimension;
  readonly scope_count: number;
  readonly covered_scope_count: number;
  readonly missing_scope_count: number;
  readonly expected_kind_count: number;
  readonly omitted_scope_count: number;
  readonly buckets: readonly TelemetryCoverageBucket[];
}

interface MutableScope {
  scope: string;
  totalEvents: number;
  kindCounts: Map<ObservationKind, number>;
}

export function auditTelemetryCoverage(
  events: readonly ObservationEvent[],
  expectedKinds: readonly (ExpectedTelemetryKind | ObservationKind)[],
  options: TelemetryCoverageOptions = {}
): TelemetryCoverageReport {
  const dimension = options.dimension ?? "trace_id";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(expectedKinds, limit);

  const expected = normalizeExpected(expectedKinds);
  const scopes = collectScopes(events, dimension);
  for (const emptyScope of options.includeEmptyScopes ?? []) {
    const scope = emptyScope.trim();
    if (scope.length > 0 && !scopes.has(scope)) {
      scopes.set(scope, { scope, totalEvents: 0, kindCounts: new Map<ObservationKind, number>() });
    }
  }

  const allBuckets = [...scopes.values()]
    .map((scope) => buildBucket(scope, expected))
    .sort((a, b) => b.missing_kind_count - a.missing_kind_count || b.total_events - a.total_events || a.scope.localeCompare(b.scope));
  const buckets = allBuckets.slice(0, limit);

  return {
    dimension,
    scope_count: allBuckets.length,
    covered_scope_count: allBuckets.filter((bucket) => bucket.status === "covered").length,
    missing_scope_count: allBuckets.filter((bucket) => bucket.status === "missing").length,
    expected_kind_count: expected.length,
    omitted_scope_count: Math.max(0, allBuckets.length - buckets.length),
    buckets
  };
}

export function formatTelemetryCoverage(report: TelemetryCoverageReport, label = "events"): string {
  const lines = [
    `SoulForge Telemetry Coverage — ${label}`,
    `Dimension: ${report.dimension}`,
    `Scopes: ${String(report.scope_count)} covered=${String(report.covered_scope_count)} missing=${String(report.missing_scope_count)} expected_kinds=${String(report.expected_kind_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No telemetry scopes found.");
    return lines.join("\n");
  }

  lines.push("Scope coverage:");
  for (const bucket of report.buckets) {
    const missing = bucket.kinds.filter((kind) => kind.status === "missing").map((kind) => `${kind.kind} ${String(kind.observed_events)}/${String(kind.expected_events)}`);
    const detail = missing.length === 0 ? "all expected kinds present" : `missing ${missing.join(", ")}`;
    lines.push(`- ${bucket.scope}: ${bucket.status} events=${String(bucket.total_events)} ${detail}`);
  }

  if (report.omitted_scope_count > 0) {
    lines.push(`... ${String(report.omitted_scope_count)} scope${report.omitted_scope_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function normalizeExpected(expectedKinds: readonly (ExpectedTelemetryKind | ObservationKind)[]): ExpectedTelemetryKind[] {
  const seen = new Set<ObservationKind>();
  return expectedKinds.map((entry) => {
    const expected = typeof entry === "string" ? { kind: entry } : entry;
    if (seen.has(expected.kind)) {
      throw new Error(`Telemetry coverage expected kind '${expected.kind}' is duplicated`);
    }
    seen.add(expected.kind);
    const minEvents = expected.minEvents ?? 1;
    if (!Number.isInteger(minEvents) || minEvents <= 0) {
      throw new Error(`Telemetry coverage minEvents for '${expected.kind}' must be a positive integer`);
    }
    return {
      kind: expected.kind,
      minEvents,
      description: expected.description
    };
  });
}

function collectScopes(events: readonly ObservationEvent[], dimension: TelemetryCoverageDimension): Map<string, MutableScope> {
  const scopes = new Map<string, MutableScope>();
  for (const event of events) {
    const scope = scopeValue(event, dimension);
    const entry = scopes.get(scope) ?? { scope, totalEvents: 0, kindCounts: new Map<ObservationKind, number>() };
    entry.totalEvents += 1;
    entry.kindCounts.set(event.kind, (entry.kindCounts.get(event.kind) ?? 0) + 1);
    scopes.set(scope, entry);
  }
  return scopes;
}

function buildBucket(scope: MutableScope, expectedKinds: readonly ExpectedTelemetryKind[]): TelemetryCoverageBucket {
  const kinds = expectedKinds.map((expected) => {
    const observedEvents = scope.kindCounts.get(expected.kind) ?? 0;
    const expectedEvents = expected.minEvents ?? 1;
    const status: TelemetryCoverageStatus = observedEvents >= expectedEvents ? "covered" : "missing";
    return {
      kind: expected.kind,
      status,
      expected_events: expectedEvents,
      observed_events: observedEvents,
      description: expected.description
    };
  });
  const missingKindCount = kinds.filter((kind) => kind.status === "missing").length;
  return {
    scope: scope.scope,
    status: missingKindCount === 0 ? "covered" : "missing",
    total_events: scope.totalEvents,
    missing_kind_count: missingKindCount,
    kinds
  };
}

function scopeValue(event: ObservationEvent, dimension: TelemetryCoverageDimension): string {
  const raw = dimension === "trace_id" ? event.trace_id : event.session_id;
  const fallback = dimension === "trace_id" ? "unknown-trace" : "unknown-session";
  const trimmed = raw?.trim();
  return trimmed === undefined || trimmed === "" ? fallback : trimmed;
}

function validateOptions(expectedKinds: readonly (ExpectedTelemetryKind | ObservationKind)[], limit: number): void {
  if (!Array.isArray(expectedKinds) || expectedKinds.length === 0) {
    throw new Error("Telemetry coverage expectedKinds must be a non-empty array");
  }
  if (limit === Number.POSITIVE_INFINITY) {
    return;
  }
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isInteger(limit)) {
    throw new Error("Telemetry coverage limit must be a positive integer");
  }
}
