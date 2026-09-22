import { EvalArtifactSchema, type ArtifactPartKind, type EvalArtifact } from "./artifact-contract.js";
import type { JsonValue } from "../src/types.js";

/**
 * Trace-backed artifact handoff scorer.
 *
 * Research basis: research/2026-05-25-a2a-protocol.md notes that A2A task
 * outputs are structured Artifacts, not strings. This scorer checks the seam
 * between steps: a produced artifact must be structured, and every consumed
 * artifact must point at a prior produced artifact rather than an implicit
 * freeform transcript blob.
 */

export type ArtifactHandoffIssueCode =
  | "invalid_trace"
  | "missing_producer"
  | "invalid_artifact"
  | "duplicate_artifact_id"
  | "missing_consumed_artifact"
  | "consumer_before_producer"
  | "raw_string_handoff"
  | "missing_required_name"
  | "missing_required_part_kind"
  | "unconsumed_required_artifact";

export interface ArtifactProducedTraceEvent {
  readonly event_type: "artifact_produced";
  readonly step_id: string;
  readonly artifact: unknown;
  readonly created_at?: string;
}

export interface ArtifactConsumedTraceEvent {
  readonly event_type: "artifact_consumed";
  readonly step_id: string;
  readonly artifact_id?: string;
  readonly source_step_id?: string;
  readonly artifact?: unknown;
  readonly input?: unknown;
  readonly created_at?: string;
}

export type ArtifactHandoffTraceEvent = ArtifactProducedTraceEvent | ArtifactConsumedTraceEvent | Record<string, unknown>;

export interface ArtifactHandoffOptions {
  /** Artifact names that must be produced at least once. */
  readonly requiredNames?: readonly string[];
  /** Part kinds that must appear across produced artifacts. */
  readonly requiredPartKinds?: readonly ArtifactPartKind[];
  /** Require every valid produced artifact to be consumed. Default: false. */
  readonly requireAllProducedConsumed?: boolean;
  /** Reject consumer events that pass raw strings instead of artifact ids/envelopes. Default: true. */
  readonly rejectRawStringHandoffs?: boolean;
}

export interface ArtifactHandoffIssue {
  readonly code: ArtifactHandoffIssueCode;
  readonly message: string;
  readonly step_id?: string;
  readonly artifact_id?: string;
}

export interface ArtifactHandoffSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly score: number;
}

export interface ArtifactHandoffReport {
  readonly passed: boolean;
  readonly overall_score: number;
  readonly produced_count: number;
  readonly consumed_count: number;
  readonly artifact_ids: readonly string[];
  readonly artifact_names: readonly string[];
  readonly part_kinds: readonly ArtifactPartKind[];
  readonly signals: readonly ArtifactHandoffSignal[];
  readonly issues: readonly ArtifactHandoffIssue[];
}

interface ProducedArtifactRecord {
  readonly step_id: string;
  readonly index: number;
  readonly artifact: EvalArtifact;
}

interface ConsumedArtifactRecord {
  readonly step_id: string;
  readonly index: number;
  readonly artifact_id: string;
  readonly source_step_id?: string;
}

export function scoreArtifactHandoff(
  traceEvents: string | readonly JsonValue[] | readonly ArtifactHandoffTraceEvent[],
  options: ArtifactHandoffOptions = {}
): ArtifactHandoffReport {
  const parsed = parseTraceEvents(traceEvents);
  if (!parsed.ok) {
    const parseIssue = makeIssue("invalid_trace", parsed.reason);
    return buildReport([], [], [parseIssue], [signal("parse_trace", false, parsed.reason)]);
  }

  const rejectRawStringHandoffs = options.rejectRawStringHandoffs ?? true;
  const produced: ProducedArtifactRecord[] = [];
  const consumed: ConsumedArtifactRecord[] = [];
  const issues: ArtifactHandoffIssue[] = [];
  const seenIds = new Set<string>();

  parsed.events.forEach((event, index) => {
    if (!isObject(event)) return;
    if (event.event_type === "artifact_produced") {
      const stepId = readString(event.step_id) ?? `event-${index.toString()}`;
      const parsedArtifact = EvalArtifactSchema.safeParse(event.artifact);
      if (!parsedArtifact.success) {
        issues.push(makeIssue("invalid_artifact", parsedArtifact.error.issues[0]?.message ?? "invalid artifact", stepId));
        return;
      }
      if (seenIds.has(parsedArtifact.data.artifactId)) {
        issues.push(makeIssue("duplicate_artifact_id", "artifact ids must be unique within a trace", stepId, parsedArtifact.data.artifactId));
        return;
      }
      seenIds.add(parsedArtifact.data.artifactId);
      produced.push({ step_id: stepId, index, artifact: parsedArtifact.data });
    }

    if (event.event_type === "artifact_consumed") {
      const stepId = readString(event.step_id) ?? `event-${index.toString()}`;
      const artifactId = readString(event.artifact_id) ?? readInlineArtifactId(event.artifact);
      if (artifactId === undefined) {
        if (rejectRawStringHandoffs && (typeof event.input === "string" || typeof event.artifact === "string")) {
          issues.push(makeIssue("raw_string_handoff", "consumer received a raw string instead of an artifact id or artifact envelope", stepId));
        } else {
          issues.push(makeIssue("missing_consumed_artifact", "consumer event did not name artifact_id or carry an artifact envelope", stepId));
        }
        return;
      }
      const sourceStepId = readString(event.source_step_id);
      if (sourceStepId !== undefined) {
        consumed.push({ step_id: stepId, index, artifact_id: artifactId, source_step_id: sourceStepId });
      } else {
        consumed.push({ step_id: stepId, index, artifact_id: artifactId });
      }
    }
  });

  const producedById = new Map(produced.map((record) => [record.artifact.artifactId, record]));
  for (const consumer of consumed) {
    const producer = producedById.get(consumer.artifact_id);
    if (!producer) {
      issues.push(makeIssue("missing_producer", "consumed artifact was never produced earlier in the trace", consumer.step_id, consumer.artifact_id));
      continue;
    }
    if (producer.index > consumer.index) {
      issues.push(makeIssue("consumer_before_producer", "consumer appears before producer in trace order", consumer.step_id, consumer.artifact_id));
    }
    if (consumer.source_step_id && consumer.source_step_id !== producer.step_id) {
      issues.push(makeIssue("missing_producer", `consumer expected source step ${consumer.source_step_id} but artifact came from ${producer.step_id}`, consumer.step_id, consumer.artifact_id));
    }
  }

  const artifactNames = unique(produced.map((record) => record.artifact.name).filter((name): name is string => Boolean(name)));
  const partKinds = unique(produced.flatMap((record) => record.artifact.parts.map((part) => part.kind)));

  for (const requiredName of options.requiredNames ?? []) {
    if (!artifactNames.includes(requiredName)) {
      issues.push(makeIssue("missing_required_name", `required artifact name not produced: ${requiredName}`));
    }
  }

  for (const requiredKind of options.requiredPartKinds ?? []) {
    if (!partKinds.includes(requiredKind)) {
      issues.push(makeIssue("missing_required_part_kind", `required artifact part kind not produced: ${requiredKind}`));
    }
  }

  if (options.requireAllProducedConsumed === true) {
    const consumedIds = new Set(consumed.map((record) => record.artifact_id));
    for (const record of produced) {
      if (!consumedIds.has(record.artifact.artifactId)) {
        issues.push(makeIssue("unconsumed_required_artifact", "produced artifact was never consumed", record.step_id, record.artifact.artifactId));
      }
    }
  }

  const signals = [
    signal("produced_structured_artifact", produced.length > 0, `${produced.length.toString()} valid artifact(s) produced`),
    signal("consumed_artifact_reference", consumed.length > 0, `${consumed.length.toString()} artifact consumption event(s) found`),
    signal("no_handoff_issues", issues.length === 0, issues.length === 0 ? "artifact handoff is replayable" : `${issues.length.toString()} handoff issue(s) found`)
  ];

  return buildReport(produced, consumed, issues, signals);
}

function parseTraceEvents(
  traceEvents: string | readonly JsonValue[] | readonly ArtifactHandoffTraceEvent[]
): { readonly ok: true; readonly events: readonly unknown[] } | { readonly ok: false; readonly reason: string } {
  if (typeof traceEvents !== "string") return { ok: true, events: traceEvents as readonly unknown[] };
  const trimmed = traceEvents.trim();
  if (trimmed.length === 0) return { ok: false, reason: "trace_events is empty" };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) return { ok: true, events: parsed };
    return { ok: true, events: [parsed] };
  } catch {
    try {
      return { ok: true, events: trimmed.split(/\n+/).map((line) => JSON.parse(line) as unknown) };
    } catch {
      return { ok: false, reason: "trace_events is neither JSON nor JSONL" };
    }
  }
}

function readInlineArtifactId(candidate: unknown): string | undefined {
  const parsed = EvalArtifactSchema.safeParse(candidate);
  return parsed.success ? parsed.data.artifactId : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function unique<T>(items: readonly T[]): readonly T[] {
  return [...new Set(items)];
}

function signal(name: string, passed: boolean, detail: string): ArtifactHandoffSignal {
  return { name, passed, detail, score: passed ? 1 : 0 };
}

function makeIssue(code: ArtifactHandoffIssueCode, message: string, step_id?: string, artifact_id?: string): ArtifactHandoffIssue {
  const result: { code: ArtifactHandoffIssueCode; message: string; step_id?: string; artifact_id?: string } = { code, message };
  if (step_id !== undefined) result.step_id = step_id;
  if (artifact_id !== undefined) result.artifact_id = artifact_id;
  return result;
}

function buildReport(
  produced: readonly ProducedArtifactRecord[],
  consumed: readonly ConsumedArtifactRecord[],
  issues: readonly ArtifactHandoffIssue[],
  signals: readonly ArtifactHandoffSignal[]
): ArtifactHandoffReport {
  const allSignals = signals.length > 0 ? signals : [signal("no_events", false, "no artifact handoff events found")];
  const overall = allSignals.reduce((sum, item) => sum + item.score, 0) / allSignals.length;
  return {
    passed: issues.length === 0 && allSignals.every((item) => item.passed),
    overall_score: overall,
    produced_count: produced.length,
    consumed_count: consumed.length,
    artifact_ids: produced.map((record) => record.artifact.artifactId),
    artifact_names: unique(produced.map((record) => record.artifact.name).filter((name): name is string => Boolean(name))),
    part_kinds: unique(produced.flatMap((record) => record.artifact.parts.map((part) => part.kind))),
    signals: allSignals,
    issues
  };
}
