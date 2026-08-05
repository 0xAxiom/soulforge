import type { ObservationEvent } from "./types.js";

export type SessionHealthStatus = "healthy" | "degraded" | "critical";

export interface SessionHealthOptions {
  readonly latencySloMs?: number | undefined;
  readonly budgetUsd?: number | undefined;
  readonly limit?: number | undefined;
}

export interface SessionHealthBucket {
  readonly session_id: string;
  readonly event_count: number;
  readonly failures: number;
  readonly failure_rate: number;
  readonly total_cost_usd: number;
  readonly latency_event_count: number;
  readonly average_latency_ms: number;
  readonly p95_latency_ms: number;
  readonly latency_slo_violations: number;
  readonly health_score: number;
  readonly status: SessionHealthStatus;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface SessionHealthReport {
  readonly session_count: number;
  readonly total_events: number;
  readonly total_failures: number;
  readonly total_cost_usd: number;
  readonly latency_slo_ms: number;
  readonly budget_usd?: number | undefined;
  readonly omitted_session_count: number;
  readonly buckets: readonly SessionHealthBucket[];
}

interface MutableBucket {
  sessionId: string;
  eventCount: number;
  failures: number;
  totalCostUsd: number;
  latencies: number[];
  latencySloViolations: number;
  firstSeenAt?: string | undefined;
  lastSeenAt?: string | undefined;
}

const DEFAULT_LATENCY_SLO_MS = 1_000;

export function buildSessionHealthReport(
  events: readonly ObservationEvent[],
  options: SessionHealthOptions = {}
): SessionHealthReport {
  const latencySloMs = options.latencySloMs ?? DEFAULT_LATENCY_SLO_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(latencySloMs, options.budgetUsd, limit);

  const buckets = new Map<string, MutableBucket>();
  let totalEvents = 0;
  let totalFailures = 0;
  let totalCostUsd = 0;

  for (const event of events) {
    const sessionId = event.session_id?.trim() || "unknown-session";
    const bucket = buckets.get(sessionId) ?? {
      sessionId,
      eventCount: 0,
      failures: 0,
      totalCostUsd: 0,
      latencies: [],
      latencySloViolations: 0
    };

    bucket.eventCount += 1;
    totalEvents += 1;

    if (isFailure(event)) {
      bucket.failures += 1;
      totalFailures += 1;
    }

    const cost = readCostUsd(event);
    if (cost > 0) {
      bucket.totalCostUsd = roundMoney(bucket.totalCostUsd + cost);
      totalCostUsd = roundMoney(totalCostUsd + cost);
    }

    if (typeof event.duration_ms === "number" && Number.isFinite(event.duration_ms) && event.duration_ms >= 0) {
      bucket.latencies.push(event.duration_ms);
      if (event.duration_ms > latencySloMs) {
        bucket.latencySloViolations += 1;
      }
    }

    bucket.firstSeenAt = earlier(bucket.firstSeenAt, event.at);
    bucket.lastSeenAt = later(bucket.lastSeenAt, event.at);
    buckets.set(sessionId, bucket);
  }

  const sorted = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, latencySloMs, options.budgetUsd))
    .sort((a, b) => {
      const byStatus = statusRank(b.status) - statusRank(a.status);
      if (byStatus !== 0) return byStatus;
      const byHealth = a.health_score - b.health_score;
      if (byHealth !== 0) return byHealth;
      const byFailures = b.failures - a.failures;
      if (byFailures !== 0) return byFailures;
      const byCost = b.total_cost_usd - a.total_cost_usd;
      if (byCost !== 0) return byCost;
      return a.session_id.localeCompare(b.session_id);
    });

  const visible = sorted.slice(0, limit);

  return {
    session_count: buckets.size,
    total_events: totalEvents,
    total_failures: totalFailures,
    total_cost_usd: roundMoney(totalCostUsd),
    latency_slo_ms: latencySloMs,
    budget_usd: options.budgetUsd,
    omitted_session_count: Math.max(0, sorted.length - visible.length),
    buckets: visible
  };
}

export function formatSessionHealth(report: SessionHealthReport, label = "events"): string {
  const lines = [
    `SoulForge Session Health — ${label}`,
    `Sessions: ${String(report.session_count)}; events=${String(report.total_events)}; failures=${String(report.total_failures)}; cost=$${report.total_cost_usd.toFixed(6)}`,
    `Latency SLO: ${String(report.latency_slo_ms)}ms${report.budget_usd === undefined ? "" : `; budget=$${report.budget_usd.toFixed(6)}`}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No observability events found.");
    return lines.join("\n");
  }

  lines.push("Worst sessions by health:");
  for (const bucket of report.buckets) {
    const window = bucket.first_seen_at === bucket.last_seen_at
      ? bucket.first_seen_at
      : `${bucket.first_seen_at ?? "?"} → ${bucket.last_seen_at ?? "?"}`;
    lines.push(
      `- ${bucket.session_id}: ${bucket.status} score=${bucket.health_score.toFixed(2)} failures=${String(bucket.failures)}/${String(bucket.event_count)} (${bucket.failure_rate.toFixed(2)}%) p95=${String(bucket.p95_latency_ms)}ms cost=$${bucket.total_cost_usd.toFixed(6)} slo_violations=${String(bucket.latency_slo_violations)} [${window ?? "no timestamp"}]`
    );
  }

  if (report.omitted_session_count > 0) {
    lines.push(`... ${String(report.omitted_session_count)} session${report.omitted_session_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(
  bucket: MutableBucket,
  latencySloMs: number,
  budgetUsd: number | undefined
): SessionHealthBucket {
  const failureRate = percent(bucket.failures, bucket.eventCount);
  const averageLatencyMs = bucket.latencies.length === 0 ? 0 : Math.round(sum(bucket.latencies) / bucket.latencies.length);
  const p95LatencyMs = percentile(bucket.latencies, 0.95);
  const latencyPenalty = p95LatencyMs <= latencySloMs || bucket.latencies.length === 0
    ? 0
    : Math.min(0.35, ((p95LatencyMs - latencySloMs) / latencySloMs) * 0.35);
  const failurePenalty = Math.min(0.45, (failureRate / 100) * 0.9);
  const costPenalty = budgetUsd === undefined || budgetUsd <= 0
    ? 0
    : Math.min(0.2, Math.max(0, bucket.totalCostUsd - budgetUsd) / budgetUsd * 0.2);
  const healthScore = roundScore(Math.max(0, 1 - failurePenalty - latencyPenalty - costPenalty));
  const status = healthScore < 0.5 || failureRate >= 50 ? "critical" : healthScore < 0.8 ? "degraded" : "healthy";

  return {
    session_id: bucket.sessionId,
    event_count: bucket.eventCount,
    failures: bucket.failures,
    failure_rate: failureRate,
    total_cost_usd: roundMoney(bucket.totalCostUsd),
    latency_event_count: bucket.latencies.length,
    average_latency_ms: averageLatencyMs,
    p95_latency_ms: p95LatencyMs,
    latency_slo_violations: bucket.latencySloViolations,
    health_score: healthScore,
    status,
    first_seen_at: bucket.firstSeenAt,
    last_seen_at: bucket.lastSeenAt
  };
}

function validateOptions(latencySloMs: number, budgetUsd: number | undefined, limit: number): void {
  if (!Number.isFinite(latencySloMs) || latencySloMs <= 0) {
    throw new Error("Session health latencySloMs must be a positive number");
  }
  if (budgetUsd !== undefined && (!Number.isFinite(budgetUsd) || budgetUsd <= 0)) {
    throw new Error("Session health budgetUsd must be a positive number when provided");
  }
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Session health limit must be a positive integer");
  }
}

function isFailure(event: ObservationEvent): boolean {
  return event.kind === "error" || !event.ok;
}

function readCostUsd(event: ObservationEvent): number {
  if (typeof event.cost_usd === "number" && Number.isFinite(event.cost_usd) && event.cost_usd > 0) {
    return event.cost_usd;
  }
  return 0;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(p * sorted.length) - 1;
  return Math.round(sorted[Math.max(0, Math.min(index, sorted.length - 1))] ?? 0);
}

function percent(count: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((count / total) * 10000) / 100;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}

function statusRank(status: SessionHealthStatus): number {
  switch (status) {
    case "critical":
      return 3;
    case "degraded":
      return 2;
    case "healthy":
      return 1;
  }
}
