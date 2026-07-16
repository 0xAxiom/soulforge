import type { ObservationEvent } from "./types.js";

export interface TraceTimelineOptions {
  readonly traceId?: string | undefined;
  readonly sort?: "asc" | "desc" | undefined;
  readonly limit?: number | undefined;
}

export interface TraceTimelineEvent {
  readonly trace_id: string;
  readonly session_id?: string | undefined;
  readonly turn_id?: string | undefined;
  readonly parent_turn_id?: string | undefined;
  readonly kind: ObservationEvent["kind"];
  readonly name: string;
  readonly ok: boolean;
  readonly at: string;
  readonly duration_ms?: number | undefined;
  readonly cost_usd?: number | undefined;
  readonly gap_ms?: number | undefined;
  readonly tool?: string | undefined;
  readonly error_class?: string | undefined;
}

export interface TraceTimeline {
  readonly trace_id: string;
  readonly events: readonly TraceTimelineEvent[];
  readonly event_count: number;
  readonly failure_count: number;
  readonly total_duration_ms: number;
  readonly total_cost_usd: number;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
  readonly orphan_parent_turn_ids: readonly string[];
}

export interface TraceTimelineReport {
  readonly total_events: number;
  readonly traces: readonly TraceTimeline[];
}

export function buildTraceTimeline(
  events: readonly ObservationEvent[],
  options: TraceTimelineOptions = {}
): TraceTimelineReport {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const filtered = options.traceId === undefined
    ? events
    : events.filter((event) => event.trace_id === options.traceId);

  const grouped = new Map<string, ObservationEvent[]>();
  for (const event of filtered) {
    const bucket = grouped.get(event.trace_id) ?? [];
    bucket.push(event);
    grouped.set(event.trace_id, bucket);
  }

  const traces = [...grouped.entries()]
    .map(([traceId, traceEvents]) => freezeTrace(traceId, traceEvents, options.sort ?? "asc"))
    .sort((a, b) => {
      const left = a.first_seen_at ?? "";
      const right = b.first_seen_at ?? "";
      const byTime = left.localeCompare(right);
      if (byTime !== 0) return byTime;
      return a.trace_id.localeCompare(b.trace_id);
    })
    .slice(0, limit);

  return {
    total_events: filtered.length,
    traces
  };
}

export function formatTraceTimeline(report: TraceTimelineReport, label = "events"): string {
  const lines = [
    `SoulForge Trace Timeline — ${label}`,
    `Events: ${String(report.total_events)}`,
    `Traces: ${String(report.traces.length)}`
  ];

  if (report.traces.length === 0) {
    lines.push("No events found.");
    return lines.join("\n");
  }

  for (const trace of report.traces) {
    lines.push(
      `- trace ${trace.trace_id}: events=${String(trace.event_count)} failures=${String(trace.failure_count)} duration=${String(trace.total_duration_ms)}ms cost=$${trace.total_cost_usd.toFixed(4)} window=${trace.first_seen_at ?? "?"} → ${trace.last_seen_at ?? "?"}`
    );
    if (trace.orphan_parent_turn_ids.length > 0) {
      lines.push(`  orphan parents: ${trace.orphan_parent_turn_ids.join(", ")}`);
    }
    for (const event of trace.events) {
      const status = event.ok ? "ok" : "fail";
      const turn = event.turn_id === undefined ? "" : ` turn=${event.turn_id}`;
      const parent = event.parent_turn_id === undefined ? "" : ` parent=${event.parent_turn_id}`;
      const tool = event.tool === undefined ? "" : ` tool=${event.tool}`;
      const gap = event.gap_ms === undefined ? "" : ` gap=${String(event.gap_ms)}ms`;
      const duration = event.duration_ms === undefined ? "" : ` duration=${String(event.duration_ms)}ms`;
      const cost = event.cost_usd === undefined ? "" : ` cost=$${event.cost_usd.toFixed(4)}`;
      const error = event.error_class === undefined ? "" : ` error=${event.error_class}`;
      lines.push(`  • ${event.at} [${status}] ${event.kind}:${event.name}${turn}${parent}${tool}${gap}${duration}${cost}${error}`);
    }
  }

  return lines.join("\n");
}

function freezeTrace(traceId: string, events: readonly ObservationEvent[], sort: "asc" | "desc"): TraceTimeline {
  const sorted = [...events].sort((a, b) => {
    const byTime = compareEventTime(a, b);
    if (byTime !== 0) return sort === "asc" ? byTime : -byTime;
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) return sort === "asc" ? byName : -byName;
    return 0;
  });

  const knownTurnIds = new Set(sorted.flatMap((event) => event.turn_id === undefined ? [] : [event.turn_id]));
  const orphanParentIds = new Set<string>();
  let previousTime: number | undefined;

  const timelineEvents = sorted.map((event) => {
    const currentTime = parseTime(event.at);
    const gap_ms = previousTime === undefined || currentTime === undefined
      ? undefined
      : Math.max(0, currentTime - previousTime);
    if (currentTime !== undefined) previousTime = currentTime;
    if (event.parent_turn_id !== undefined && !knownTurnIds.has(event.parent_turn_id)) {
      orphanParentIds.add(event.parent_turn_id);
    }

    return {
      trace_id: event.trace_id,
      session_id: event.session_id,
      turn_id: event.turn_id,
      parent_turn_id: event.parent_turn_id,
      kind: event.kind,
      name: event.name,
      ok: event.ok,
      at: event.at,
      duration_ms: event.duration_ms,
      cost_usd: event.cost_usd,
      gap_ms,
      tool: event.tool,
      error_class: event.error?.error_class
    } satisfies TraceTimelineEvent;
  });

  return {
    trace_id: traceId,
    events: timelineEvents,
    event_count: sorted.length,
    failure_count: sorted.filter((event) => !event.ok).length,
    total_duration_ms: sorted.reduce((total, event) => total + (event.duration_ms ?? 0), 0),
    total_cost_usd: roundMoney(sorted.reduce((total, event) => total + (event.cost_usd ?? 0), 0)),
    first_seen_at: firstTimestamp(sorted),
    last_seen_at: lastTimestamp(sorted),
    orphan_parent_turn_ids: [...orphanParentIds].sort()
  };
}

function compareEventTime(a: ObservationEvent, b: ObservationEvent): number {
  const left = parseTime(a.at);
  const right = parseTime(b.at);
  if (left !== undefined && right !== undefined && left !== right) return left - right;
  if (left !== undefined && right === undefined) return -1;
  if (left === undefined && right !== undefined) return 1;
  return a.at.localeCompare(b.at);
}

function firstTimestamp(events: readonly ObservationEvent[]): string | undefined {
  return events.find((event) => parseTime(event.at) !== undefined)?.at ?? events[0]?.at;
}

function lastTimestamp(events: readonly ObservationEvent[]): string | undefined {
  return [...events].reverse().find((event) => parseTime(event.at) !== undefined)?.at ?? events[events.length - 1]?.at;
}

function parseTime(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function validateLimit(limit: number): void {
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Trace timeline limit must be a positive integer");
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
