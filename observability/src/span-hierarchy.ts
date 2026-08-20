import type { ObservationEvent } from "./types.js";

export type SpanHierarchyIssueCode =
  | "missing_span_id"
  | "missing_root_trace_span"
  | "orphan_parent_span"
  | "parent_trace_mismatch"
  | "self_parent_span"
  | "span_cycle";

export type SpanHierarchySeverity = "error" | "warning";

export interface SpanHierarchyOptions {
  readonly requireRootTraceSpan?: boolean | undefined;
  readonly requireSpanIdsForAllEvents?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface SpanHierarchyIssue {
  readonly code: SpanHierarchyIssueCode;
  readonly severity: SpanHierarchySeverity;
  readonly trace_id: string;
  readonly event_name: string;
  readonly event_index: number;
  readonly detail: string;
}

export interface SpanHierarchyReport {
  readonly total_events: number;
  readonly traces: number;
  readonly span_events: number;
  readonly issue_count: number;
  readonly error_count: number;
  readonly warning_count: number;
  readonly ok: boolean;
  readonly issues: readonly SpanHierarchyIssue[];
}

const SPAN_KINDS = new Set(["trace", "agent", "generation", "tool_call", "handoff", "guardrail"]);

export function auditSpanHierarchy(
  events: readonly ObservationEvent[],
  options: SpanHierarchyOptions = {}
): SpanHierarchyReport {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const issues: SpanHierarchyIssue[] = [];
  const traces = new Map<string, { rootCount: number; indexes: number[] }>();
  const spanById = new Map<string, { event: ObservationEvent; index: number; traceId: string }>();
  const parentBySpanId = new Map<string, string>();

  events.forEach((event, index) => {
    const traceId = normalizeTraceId(event.trace_id);
    const trace = traces.get(traceId) ?? { rootCount: 0, indexes: [] };
    trace.indexes.push(index);
    if (event.kind === "trace" && spanId(event) !== undefined && parentSpanId(event) === undefined) {
      trace.rootCount += 1;
    }
    traces.set(traceId, trace);

    const id = spanId(event);
    const isSpan = isSpanEvent(event);
    if ((isSpan || options.requireSpanIdsForAllEvents === true) && id === undefined) {
      issues.push(issue("missing_span_id", "error", event, index, `${event.kind} event has no span_id; span hierarchy cannot place it.`));
    }
    if (id !== undefined) {
      spanById.set(id, { event, index, traceId });
      const parentId = parentSpanId(event);
      if (parentId !== undefined) parentBySpanId.set(id, parentId);
    }
  });

  if (options.requireRootTraceSpan === true) {
    for (const [traceId, trace] of traces.entries()) {
      if (trace.rootCount === 0) {
        const firstIndex = trace.indexes[0] ?? 0;
        const firstEvent = events[firstIndex];
        if (firstEvent !== undefined) {
          issues.push(issue("missing_root_trace_span", "warning", firstEvent, firstIndex, `Trace ${traceId} has no root kind=trace event with a span_id.`));
        }
      }
    }
  }

  for (const [id, parentId] of parentBySpanId.entries()) {
    const child = spanById.get(id);
    if (child === undefined) continue;
    if (id === parentId) {
      issues.push(issue("self_parent_span", "error", child.event, child.index, `span_id ${id} lists itself as parent_span_id.`));
      continue;
    }
    const parent = spanById.get(parentId);
    if (parent === undefined) {
      issues.push(issue("orphan_parent_span", "error", child.event, child.index, `parent_span_id ${parentId} was not emitted in this batch.`));
      continue;
    }
    if (parent.traceId !== child.traceId) {
      issues.push(issue("parent_trace_mismatch", "error", child.event, child.index, `parent_span_id ${parentId} belongs to trace ${parent.traceId}, not ${child.traceId}.`));
    }
  }

  for (const id of spanById.keys()) {
    const cycle = findCycle(id, parentBySpanId);
    if (cycle !== undefined) {
      const entry = spanById.get(id);
      if (entry !== undefined) {
        issues.push(issue("span_cycle", "error", entry.event, entry.index, `span ancestry contains a cycle: ${cycle.join(" -> ")}.`));
      }
    }
  }

  const errorCount = issues.filter((entry) => entry.severity === "error").length;
  const warningCount = issues.length - errorCount;
  return {
    total_events: events.length,
    traces: traces.size,
    span_events: events.filter(isSpanEvent).length,
    issue_count: issues.length,
    error_count: errorCount,
    warning_count: warningCount,
    ok: errorCount === 0,
    issues: issues.slice(0, limit)
  };
}

export function formatSpanHierarchy(report: SpanHierarchyReport, label = "events"): string {
  const lines = [
    `SoulForge Span Hierarchy — ${label}`,
    `Events: ${String(report.total_events)}`,
    `Traces: ${String(report.traces)}`,
    `Span events: ${String(report.span_events)}`,
    `Issues: ${String(report.issue_count)} errors=${String(report.error_count)} warnings=${String(report.warning_count)}`,
    `Status: ${report.ok ? "ok" : "needs attention"}`
  ];

  if (report.issues.length === 0) {
    lines.push("No span hierarchy issues found.");
    return lines.join("\n");
  }

  lines.push("Issues:");
  for (const entry of report.issues) {
    lines.push(`- [${entry.severity}] ${entry.code} event#${String(entry.event_index)} trace=${entry.trace_id} name=${entry.event_name}: ${entry.detail}`);
  }
  if (report.issues.length < report.issue_count) {
    lines.push(`… ${String(report.issue_count - report.issues.length)} more issue(s) omitted by limit.`);
  }
  return lines.join("\n");
}

function isSpanEvent(event: ObservationEvent): boolean {
  return SPAN_KINDS.has(event.kind);
}

function spanId(event: ObservationEvent): string | undefined {
  const value = event.span_id ?? stringAttribute(event, "span_id");
  return normalizeOptional(value);
}

function parentSpanId(event: ObservationEvent): string | undefined {
  const value = event.parent_span_id ?? stringAttribute(event, "parent_span_id");
  return normalizeOptional(value);
}

function stringAttribute(event: ObservationEvent, key: string): string | undefined {
  const value = event.attributes?.[key];
  return typeof value === "string" ? value : undefined;
}

function normalizeTraceId(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "unknown-trace";
}

function normalizeOptional(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function issue(
  code: SpanHierarchyIssueCode,
  severity: SpanHierarchySeverity,
  event: ObservationEvent,
  eventIndex: number,
  detail: string
): SpanHierarchyIssue {
  return {
    code,
    severity,
    trace_id: normalizeTraceId(event.trace_id),
    event_name: event.name,
    event_index: eventIndex,
    detail
  };
}

function findCycle(start: string, parents: ReadonlyMap<string, string>): string[] | undefined {
  const seen = new Set<string>();
  const path: string[] = [];
  let current: string | undefined = start;
  while (current !== undefined) {
    if (seen.has(current)) {
      const cycleStart = path.indexOf(current);
      return [...path.slice(cycleStart), current];
    }
    seen.add(current);
    path.push(current);
    current = parents.get(current);
  }
  return undefined;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Span hierarchy issue limit must be a positive integer");
  }
}
