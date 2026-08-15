import type { ObservationEvent } from "./types.js";

export interface TraceSequenceOptions {
  readonly traceId?: string | undefined;
  readonly limit?: number | undefined;
  readonly title?: string | undefined;
}

export interface TraceSequenceStep {
  readonly trace_id: string;
  readonly at: string;
  readonly kind: ObservationEvent["kind"];
  readonly name: string;
  readonly ok: boolean;
  readonly actor: string;
  readonly mermaid_actor_id: string;
  readonly direction: "agent_to_actor" | "actor_to_agent";
  readonly label: string;
  readonly malformed_timestamp: boolean;
}

export interface TraceSequenceDiagram {
  readonly trace_id: string;
  readonly step_count: number;
  readonly omitted_step_count: number;
  readonly malformed_timestamp_count: number;
  readonly participants: readonly { readonly id: string; readonly label: string }[];
  readonly steps: readonly TraceSequenceStep[];
  readonly mermaid: string;
}

export interface TraceSequenceReport {
  readonly total_events: number;
  readonly omitted_trace_count: number;
  readonly diagrams: readonly TraceSequenceDiagram[];
}

export function buildTraceSequenceReport(
  events: readonly ObservationEvent[],
  options: TraceSequenceOptions = {}
): TraceSequenceReport {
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

  const allDiagrams = [...grouped.entries()]
    .map(([traceId, traceEvents]) => buildDiagram(traceId, traceEvents, limit, options.title))
    .sort((a, b) => {
      const left = a.steps[0]?.at ?? "";
      const right = b.steps[0]?.at ?? "";
      const byTime = left.localeCompare(right);
      if (byTime !== 0) return byTime;
      return a.trace_id.localeCompare(b.trace_id);
    });

  return {
    total_events: filtered.length,
    omitted_trace_count: 0,
    diagrams: allDiagrams
  };
}

export function formatTraceSequences(report: TraceSequenceReport): string {
  if (report.diagrams.length === 0) {
    return "SoulForge Trace Sequences\nNo trace events found.";
  }
  return report.diagrams.map((diagram) => diagram.mermaid).join("\n\n");
}

function buildDiagram(
  traceId: string,
  events: readonly ObservationEvent[],
  limit: number,
  title: string | undefined
): TraceSequenceDiagram {
  const sorted = [...events].sort(compareEvents);
  const limited = sorted.slice(0, limit);
  const omittedStepCount = Math.max(0, sorted.length - limited.length);
  const actorIds = new Map<string, string>();

  const steps = limited.map((event) => {
    const actor = actorLabel(event);
    const mermaidActorId = actorIds.get(actor) ?? nextActorId(actorIds.size);
    actorIds.set(actor, mermaidActorId);
    const direction = directionFor(event);
    return {
      trace_id: event.trace_id,
      at: event.at,
      kind: event.kind,
      name: event.name,
      ok: event.ok,
      actor,
      mermaid_actor_id: mermaidActorId,
      direction,
      label: eventLabel(event),
      malformed_timestamp: parseTime(event.at) === undefined
    } satisfies TraceSequenceStep;
  });

  const participants = [...actorIds.entries()]
    .map(([label, id]) => ({ id, label }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return {
    trace_id: traceId,
    step_count: sorted.length,
    omitted_step_count: omittedStepCount,
    malformed_timestamp_count: sorted.filter((event) => parseTime(event.at) === undefined).length,
    participants,
    steps,
    mermaid: renderMermaid(traceId, participants, steps, omittedStepCount, title)
  };
}

function renderMermaid(
  traceId: string,
  participants: readonly { readonly id: string; readonly label: string }[],
  steps: readonly TraceSequenceStep[],
  omittedStepCount: number,
  title: string | undefined
): string {
  const lines = ["sequenceDiagram", `  title ${escapeMermaidText(title ?? `SoulForge trace ${traceId}`)}`, "  participant Agent"];
  for (const participant of participants) {
    lines.push(`  participant ${participant.id} as ${escapeMermaidText(participant.label)}`);
  }
  for (const step of steps) {
    const arrow = step.ok ? (step.direction === "agent_to_actor" ? "->>" : "-->>") : "--x";
    const from = step.direction === "agent_to_actor" ? "Agent" : step.mermaid_actor_id;
    const to = step.direction === "agent_to_actor" ? step.mermaid_actor_id : "Agent";
    lines.push(`  ${from}${arrow}${to}: ${escapeMermaidText(step.label)}`);
  }
  if (omittedStepCount > 0) {
    lines.push(`  Note over Agent: omitted ${String(omittedStepCount)} event(s) by limit`);
  }
  return lines.join("\n");
}

function actorLabel(event: ObservationEvent): string {
  const raw = event.tool ?? event.upstream ?? event.name;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : "unknown-actor";
}

function directionFor(event: ObservationEvent): TraceSequenceStep["direction"] {
  return event.kind === "tool_call" ? "agent_to_actor" : "actor_to_agent";
}

function eventLabel(event: ObservationEvent): string {
  const status = event.ok ? "ok" : "fail";
  const duration = event.duration_ms === undefined ? "" : ` ${String(event.duration_ms)}ms`;
  const cost = event.cost_usd === undefined ? "" : ` $${event.cost_usd.toFixed(6)}`;
  const error = event.error?.error_class === undefined ? "" : ` ${event.error.error_class}`;
  return `${event.kind}:${event.name} [${status}]${duration}${cost}${error}`;
}

function compareEvents(a: ObservationEvent, b: ObservationEvent): number {
  const left = parseTime(a.at);
  const right = parseTime(b.at);
  if (left !== undefined && right !== undefined && left !== right) return left - right;
  if (left !== undefined && right === undefined) return -1;
  if (left === undefined && right !== undefined) return 1;
  const byAt = a.at.localeCompare(b.at);
  if (byAt !== 0) return byAt;
  return a.name.localeCompare(b.name);
}

function parseTime(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function nextActorId(index: number): string {
  return `Actor${String(index + 1)}`;
}

function escapeMermaidText(value: string): string {
  return value.replace(/[\n\r:]/g, " ").replace(/#/g, "num").trim();
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Trace sequence limit must be a positive integer");
  }
}
