import type { ObservationEvent } from "./types.js";

export interface CriticalPathOptions {
  readonly traceId?: string | undefined;
  readonly limit?: number | undefined;
  readonly includeKinds?: readonly ObservationEvent["kind"][] | undefined;
}

export interface CriticalPathSpan {
  readonly span_id: string;
  readonly parent_span_id?: string | undefined;
  readonly trace_id: string;
  readonly kind: ObservationEvent["kind"];
  readonly name: string;
  readonly tool?: string | undefined;
  readonly ok: boolean;
  readonly duration_ms: number;
  readonly at: string;
}

export interface CriticalPathTrace {
  readonly trace_id: string;
  readonly span_count: number;
  readonly root_span_count: number;
  readonly critical_path_ms: number;
  readonly failed_span_count: number;
  readonly malformed_span_count: number;
  readonly orphan_span_count: number;
  readonly path: readonly CriticalPathSpan[];
}

export interface CriticalPathReport {
  readonly trace_count: number;
  readonly considered_span_count: number;
  readonly malformed_span_count: number;
  readonly orphan_span_count: number;
  readonly traces: readonly CriticalPathTrace[];
}

interface MutableSpan extends CriticalPathSpan {
  children: MutableSpan[];
}

const DEFAULT_KINDS = new Set<ObservationEvent["kind"]>([
  "agent",
  "generation",
  "tool_call",
  "handoff",
  "guardrail",
  "latency"
]);

export function buildCriticalPathReport(
  events: readonly ObservationEvent[],
  options: CriticalPathOptions = {}
): CriticalPathReport {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);
  const kinds = new Set(options.includeKinds ?? [...DEFAULT_KINDS]);
  const malformedByTrace = new Map<string, number>();
  const spansByTrace = new Map<string, MutableSpan[]>();

  for (const event of events) {
    if (options.traceId !== undefined && event.trace_id !== options.traceId) continue;
    if (!kinds.has(event.kind)) continue;
    const traceId = normalize(event.trace_id, "unknown-trace");
    const spanId = normalizeOptional(event.span_id ?? stringAttribute(event, "span_id"));
    const duration = event.duration_ms;
    if (spanId === undefined || duration === undefined || !Number.isFinite(duration) || duration < 0) {
      malformedByTrace.set(traceId, (malformedByTrace.get(traceId) ?? 0) + 1);
      continue;
    }

    const span = {
      span_id: spanId,
      parent_span_id: normalizeOptional(event.parent_span_id ?? stringAttribute(event, "parent_span_id")),
      trace_id: traceId,
      kind: event.kind,
      name: event.name,
      tool: event.tool,
      ok: event.ok,
      duration_ms: duration,
      at: event.at,
      children: []
    } satisfies MutableSpan;
    const bucket = spansByTrace.get(traceId) ?? [];
    bucket.push(span);
    spansByTrace.set(traceId, bucket);
  }

  const traceIds = new Set([...spansByTrace.keys(), ...malformedByTrace.keys()]);
  const traces = [...traceIds].map((traceId) => buildTrace(traceId, spansByTrace.get(traceId) ?? [], malformedByTrace.get(traceId) ?? 0));
  const sorted = traces
    .sort((a, b) => {
      const byDuration = b.critical_path_ms - a.critical_path_ms;
      if (byDuration !== 0) return byDuration;
      return a.trace_id.localeCompare(b.trace_id);
    })
    .slice(0, limit);

  return {
    trace_count: traceIds.size,
    considered_span_count: traces.reduce((total, trace) => total + trace.span_count, 0),
    malformed_span_count: traces.reduce((total, trace) => total + trace.malformed_span_count, 0),
    orphan_span_count: traces.reduce((total, trace) => total + trace.orphan_span_count, 0),
    traces: sorted
  };
}

export function formatCriticalPathReport(report: CriticalPathReport, label = "events"): string {
  const lines = [
    `SoulForge Critical Path — ${label}`,
    `Traces: ${String(report.trace_count)}`,
    `Spans: ${String(report.considered_span_count)}`,
    `Malformed spans: ${String(report.malformed_span_count)}`,
    `Orphan spans: ${String(report.orphan_span_count)}`
  ];
  if (report.traces.length === 0) {
    lines.push("No timed spans found.");
    return lines.join("\n");
  }
  lines.push("Slowest trace paths:");
  for (const trace of report.traces) {
    const path = trace.path.map((span) => `${span.kind}:${span.name}(${String(span.duration_ms)}ms)`).join(" -> ");
    lines.push(`- ${trace.trace_id}: ${String(trace.critical_path_ms)}ms path=${path || "none"} failures=${String(trace.failed_span_count)} roots=${String(trace.root_span_count)} orphans=${String(trace.orphan_span_count)} malformed=${String(trace.malformed_span_count)}`);
  }
  return lines.join("\n");
}

function buildTrace(traceId: string, spans: readonly MutableSpan[], malformedSpanCount: number): CriticalPathTrace {
  const byId = new Map<string, MutableSpan>();
  for (const span of spans) byId.set(span.span_id, { ...span, children: [] });

  let orphanSpanCount = 0;
  const roots: MutableSpan[] = [];
  for (const span of byId.values()) {
    if (span.parent_span_id === undefined) {
      roots.push(span);
      continue;
    }
    const parent = byId.get(span.parent_span_id);
    if (parent === undefined) {
      orphanSpanCount += 1;
      roots.push(span);
    } else {
      parent.children.push(span);
    }
  }

  for (const span of byId.values()) {
    span.children.sort((a, b) => compareSpanOrder(a, b));
  }
  roots.sort((a, b) => compareSpanOrder(a, b));

  const candidates = roots.length === 0 ? [...byId.values()] : roots;
  const best = candidates.map((span) => bestPathFrom(span, new Set())).sort((a, b) => b.total - a.total)[0] ?? { total: 0, path: [] };

  return {
    trace_id: traceId,
    span_count: spans.length,
    root_span_count: roots.length,
    critical_path_ms: round(best.total),
    failed_span_count: spans.filter((span) => span.ok === false).length,
    malformed_span_count: malformedSpanCount,
    orphan_span_count: orphanSpanCount,
    path: best.path.map(stripChildren)
  };
}

function bestPathFrom(span: MutableSpan, seen: Set<string>): { total: number; path: readonly MutableSpan[] } {
  if (seen.has(span.span_id)) return { total: 0, path: [] };
  const nextSeen = new Set(seen);
  nextSeen.add(span.span_id);
  const childBest = span.children.map((child) => bestPathFrom(child, nextSeen)).sort((a, b) => b.total - a.total)[0];
  if (childBest === undefined) return { total: span.duration_ms, path: [span] };
  return { total: span.duration_ms + childBest.total, path: [span, ...childBest.path] };
}

function stripChildren(span: MutableSpan): CriticalPathSpan {
  return {
    span_id: span.span_id,
    parent_span_id: span.parent_span_id,
    trace_id: span.trace_id,
    kind: span.kind,
    name: span.name,
    tool: span.tool,
    ok: span.ok,
    duration_ms: span.duration_ms,
    at: span.at
  };
}

function compareSpanOrder(a: CriticalPathSpan, b: CriticalPathSpan): number {
  const byAt = a.at.localeCompare(b.at);
  if (byAt !== 0) return byAt;
  return a.span_id.localeCompare(b.span_id);
}

function stringAttribute(event: ObservationEvent, key: string): string | undefined {
  const value = event.attributes?.[key];
  return typeof value === "string" ? value : undefined;
}

function normalize(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function normalizeOptional(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Critical path limit must be a positive integer");
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
