import type { JsonValue, ObservationEvent } from "./types.js";

export type CompactionBoundaryIssueCode = "missing_checkpoint" | "late_checkpoint" | "malformed_compaction" | "orphan_checkpoint";
export type CompactionBoundaryStatus = "ok" | "warn" | "fail";

export interface CompactionBoundaryOptions {
  /** Maximum allowed delay from compaction telemetry to checkpoint receipt. Defaults to 5 minutes. */
  readonly maxCheckpointDelayMs?: number | undefined;
  /** Require checkpoint receipts to be in the same session as the compaction event. Defaults to true. */
  readonly requireSameSession?: boolean | undefined;
}

export interface CompactionBoundaryIssue {
  readonly code: CompactionBoundaryIssueCode;
  readonly severity: "warn" | "error";
  readonly trace_id: string;
  readonly session_id?: string | undefined;
  readonly compaction_id?: string | undefined;
  readonly event_name: string;
  readonly message: string;
}

export interface CompactionBoundaryPair {
  readonly compaction_id: string;
  readonly trace_id: string;
  readonly session_id?: string | undefined;
  readonly compacted_at: string;
  readonly checkpoint_at: string;
  readonly checkpoint_delay_ms: number;
  readonly checkpoint_name: string;
}

export interface CompactionBoundaryReport {
  readonly status: CompactionBoundaryStatus;
  readonly compaction_count: number;
  readonly checkpoint_count: number;
  readonly paired_count: number;
  readonly issue_count: number;
  readonly max_checkpoint_delay_ms: number;
  readonly pairs: readonly CompactionBoundaryPair[];
  readonly issues: readonly CompactionBoundaryIssue[];
}

interface CompactionMarker {
  readonly id: string | undefined;
  readonly event: ObservationEvent;
  readonly atMs: number | undefined;
}

interface CheckpointMarker {
  readonly compactionId: string | undefined;
  readonly event: ObservationEvent;
  readonly atMs: number | undefined;
}

export function auditCompactionBoundaries(
  events: readonly ObservationEvent[],
  options: CompactionBoundaryOptions = {}
): CompactionBoundaryReport {
  const maxDelay = options.maxCheckpointDelayMs ?? 5 * 60 * 1000;
  if (!Number.isFinite(maxDelay) || maxDelay < 0) throw new Error("max checkpoint delay must be a non-negative finite number");
  const requireSameSession = options.requireSameSession ?? true;

  const compactions: CompactionMarker[] = [];
  const checkpoints: CheckpointMarker[] = [];
  const issues: CompactionBoundaryIssue[] = [];

  for (const event of events) {
    if (isCompactionEvent(event)) {
      const marker = { id: stringAttr(event, "compaction_id"), event, atMs: parseTime(event.at) };
      compactions.push(marker);
      if (marker.id === undefined) {
        issues.push(issue("malformed_compaction", "error", event, undefined, "Compaction event is missing attributes.compaction_id."));
      }
      if (marker.atMs === undefined) {
        issues.push(issue("malformed_compaction", "error", event, marker.id, "Compaction event has an invalid timestamp."));
      }
    }
    if (isCheckpointEvent(event)) {
      checkpoints.push({ compactionId: stringAttr(event, "checkpoint_for_compaction_id") ?? stringAttr(event, "compaction_id"), event, atMs: parseTime(event.at) });
    }
  }

  const usedCheckpoints = new Set<number>();
  const pairs: CompactionBoundaryPair[] = [];

  for (const compaction of compactions) {
    if (compaction.id === undefined || compaction.atMs === undefined) continue;
    const compactionId = compaction.id;
    const compactedAtMs = compaction.atMs;
    const matchIndex = checkpoints.findIndex((checkpoint, index) => {
      if (usedCheckpoints.has(index)) return false;
      if (checkpoint.compactionId !== compactionId) return false;
      if (checkpoint.event.trace_id !== compaction.event.trace_id) return false;
      if (requireSameSession && checkpoint.event.session_id !== compaction.event.session_id) return false;
      if (checkpoint.atMs === undefined) return false;
      return checkpoint.atMs >= compactedAtMs;
    });

    if (matchIndex === -1) {
      issues.push(issue("missing_checkpoint", "error", compaction.event, compactionId, "Compaction has no later checkpoint receipt in the same trace."));
      continue;
    }

    usedCheckpoints.add(matchIndex);
    const checkpoint = checkpoints[matchIndex]!;
    const delay = checkpoint.atMs! - compactedAtMs;
    if (delay > maxDelay) {
      issues.push(issue("late_checkpoint", "warn", checkpoint.event, compaction.id, `Checkpoint arrived after ${String(delay)}ms, beyond the ${String(maxDelay)}ms boundary.`));
    }
    pairs.push({
      compaction_id: compaction.id,
      trace_id: compaction.event.trace_id,
      session_id: compaction.event.session_id,
      compacted_at: compaction.event.at,
      checkpoint_at: checkpoint.event.at,
      checkpoint_delay_ms: delay,
      checkpoint_name: checkpoint.event.name
    });
  }

  checkpoints.forEach((checkpoint, index) => {
    if (usedCheckpoints.has(index)) return;
    if (checkpoint.compactionId === undefined) return;
    const hasSource = compactions.some((compaction) => compaction.id === checkpoint.compactionId && compaction.event.trace_id === checkpoint.event.trace_id);
    if (!hasSource) {
      issues.push(issue("orphan_checkpoint", "warn", checkpoint.event, checkpoint.compactionId, "Checkpoint receipt points at a compaction id not present in this event batch."));
    }
  });

  const hasErrors = issues.some((entry) => entry.severity === "error");
  const status: CompactionBoundaryStatus = hasErrors ? "fail" : issues.length > 0 ? "warn" : "ok";
  return {
    status,
    compaction_count: compactions.length,
    checkpoint_count: checkpoints.length,
    paired_count: pairs.length,
    issue_count: issues.length,
    max_checkpoint_delay_ms: maxDelay,
    pairs,
    issues
  };
}

export function formatCompactionBoundaries(report: CompactionBoundaryReport, label = "compaction boundaries"): string {
  const lines = [
    `SoulForge Compaction Boundaries — ${label}`,
    `Status: ${report.status}`,
    `Compactions: ${String(report.compaction_count)}; checkpoints=${String(report.checkpoint_count)} paired=${String(report.paired_count)} issues=${String(report.issue_count)} max_delay_ms=${String(report.max_checkpoint_delay_ms)}`
  ];
  if (report.pairs.length > 0) {
    lines.push("Pairs:");
    for (const pair of report.pairs) {
      lines.push(`- ${pair.compaction_id} trace=${pair.trace_id} delay_ms=${String(pair.checkpoint_delay_ms)} checkpoint=${pair.checkpoint_name}`);
    }
  }
  if (report.issues.length > 0) {
    lines.push("Issues:");
    for (const entry of report.issues) {
      lines.push(`- ${entry.severity} ${entry.code} trace=${entry.trace_id} compaction=${entry.compaction_id ?? "unknown"}: ${entry.message}`);
    }
  }
  if (report.pairs.length === 0 && report.issues.length === 0) lines.push("No compaction boundary telemetry found.");
  return lines.join("\n");
}

function isCompactionEvent(event: ObservationEvent): boolean {
  return event.name === "context.compaction" || booleanAttr(event, "context_compaction") || booleanAttr(event, "compaction_event");
}

function isCheckpointEvent(event: ObservationEvent): boolean {
  if (event.kind !== "receipt") return false;
  if (stringAttr(event, "checkpoint_for_compaction_id") !== undefined) return true;
  return event.name.includes("checkpoint") && stringAttr(event, "compaction_id") !== undefined;
}

function issue(
  code: CompactionBoundaryIssueCode,
  severity: "warn" | "error",
  event: ObservationEvent,
  compactionId: string | undefined,
  message: string
): CompactionBoundaryIssue {
  return {
    code,
    severity,
    trace_id: event.trace_id,
    session_id: event.session_id,
    compaction_id: compactionId,
    event_name: event.name,
    message
  };
}

function stringAttr(event: ObservationEvent, key: string): string | undefined {
  const value: JsonValue | undefined = event.attributes?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function booleanAttr(event: ObservationEvent, key: string): boolean {
  return event.attributes?.[key] === true;
}

function parseTime(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
