/**
 * Session report — combines cost, latency, and error primitives into a
 * single summary over a set of JSONL observation events.
 *
 * No side effects. Pass any slice of events: one day's JSONL, a trace,
 * or a filtered subset. All primitives delegate to existing infrastructure.
 */

import type { ObservationEvent } from "./types.js";
import { CostLedger } from "./cost.js";
import { LatencyHistogram } from "./latency.js";
import { groupErrors, type ErrorGroup } from "./errors.js";

// ─── Public types ─────────────────────────────────────────────────────────────

export interface LatencyStats {
  readonly count: number;
  readonly p50_ms: number;
  readonly p95_ms: number;
  readonly p99_ms: number;
  readonly max_ms: number;
}

export interface EventCounts {
  readonly total: number;
  readonly by_kind: Readonly<Record<string, number>>;
}

export interface SessionReport {
  readonly generated_at: string;
  readonly event_counts: EventCounts;
  readonly cost: {
    readonly total_usd: number;
    readonly total_usdc: number;
    readonly event_count: number;
  };
  readonly latency: LatencyStats;
  readonly errors: readonly ErrorGroup[];
  readonly soul_versions: readonly string[];
}

// ─── Builder ──────────────────────────────────────────────────────────────────

export function buildReport(events: readonly ObservationEvent[]): SessionReport {
  // Event counts
  const by_kind: Record<string, number> = {};
  for (const event of events) {
    by_kind[event.kind] = (by_kind[event.kind] ?? 0) + 1;
  }

  // Cost (delegates to CostLedger.summarize)
  const costSummary = CostLedger.summarize(events);

  // Latency (delegates to LatencyHistogram.fromEvents)
  const histogram = LatencyHistogram.fromEvents(events);
  const latencyEvents = events.filter(
    (e): e is ObservationEvent & { duration_ms: number } =>
      e.kind === "latency" && e.duration_ms !== undefined
  );
  const maxMs = latencyEvents.length > 0
    ? Math.max(...latencyEvents.map((e) => e.duration_ms))
    : 0;
  const latency: LatencyStats = {
    count: latencyEvents.length,
    p50_ms: histogram.percentile(50),
    p95_ms: histogram.percentile(95),
    p99_ms: histogram.percentile(99),
    max_ms: maxMs,
  };

  // Errors (delegates to groupErrors)
  const errors = groupErrors(events);

  // Unique soul versions in the event set
  const soul_versions = [
    ...new Set(
      events
        .map((e) => e.soul_version)
        .filter((v): v is string => v !== undefined)
    ),
  ].sort();

  return {
    generated_at: new Date().toISOString(),
    event_counts: { total: events.length, by_kind },
    cost: {
      total_usd: costSummary.total_cost_usd,
      total_usdc: costSummary.total_usdc_amount,
      event_count: costSummary.events,
    },
    latency,
    errors,
    soul_versions,
  };
}

// ─── Formatter ────────────────────────────────────────────────────────────────

export function formatReport(report: SessionReport, filePath: string): string {
  const lines: string[] = [];

  lines.push(`\nSoulForge Session Report — ${report.generated_at}`);
  lines.push(`File: ${filePath}\n`);

  lines.push(`Events: ${report.event_counts.total}`);
  for (const [kind, count] of Object.entries(report.event_counts.by_kind).sort()) {
    lines.push(`  ${kind}: ${count}`);
  }

  lines.push(`\nCost:`);
  lines.push(`  USD:  $${report.cost.total_usd.toFixed(6)}`);
  lines.push(`  USDC: ${report.cost.total_usdc.toFixed(6)}`);

  if (report.latency.count > 0) {
    lines.push(`\nLatency (n=${report.latency.count}):`);
    lines.push(`  p50: ${report.latency.p50_ms}ms`);
    lines.push(`  p95: ${report.latency.p95_ms}ms`);
    lines.push(`  p99: ${report.latency.p99_ms}ms`);
    lines.push(`  max: ${report.latency.max_ms}ms`);
  }

  if (report.errors.length > 0) {
    lines.push(`\nTop Errors (by frequency):`);
    for (const err of report.errors.slice(0, 5)) {
      lines.push(`  [${err.count}x] ${err.error_class} — ${err.tool} via ${err.upstream}`);
    }
  }

  if (report.soul_versions.length > 0) {
    lines.push(`\nSoul Versions:`);
    for (const v of report.soul_versions) {
      lines.push(`  ${v}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}
