import type { ObservationEvent } from "./types.js";

export type IdleGapSeverity = "warn" | "critical";

export interface IdleGapAuditOptions {
  readonly thresholdMs?: number | undefined;
  readonly criticalThresholdMs?: number | undefined;
  readonly traceId?: string | undefined;
  readonly limit?: number | undefined;
}

export interface IdleGapIssue {
  readonly trace_id: string;
  readonly severity: IdleGapSeverity;
  readonly gap_ms: number;
  readonly previous_event_name: string;
  readonly previous_event_at: string;
  readonly next_event_name: string;
  readonly next_event_at: string;
  readonly session_id?: string | undefined;
  readonly turn_id?: string | undefined;
}

export interface IdleGapTraceSummary {
  readonly trace_id: string;
  readonly event_count: number;
  readonly issue_count: number;
  readonly max_gap_ms: number;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface IdleGapAuditReport {
  readonly threshold_ms: number;
  readonly critical_threshold_ms: number;
  readonly total_events: number;
  readonly malformed_timestamp_count: number;
  readonly trace_count: number;
  readonly issue_count: number;
  readonly omitted_issue_count: number;
  readonly traces: readonly IdleGapTraceSummary[];
  readonly issues: readonly IdleGapIssue[];
}

const DEFAULT_THRESHOLD_MS = 5 * 60 * 1000;

export function auditIdleGaps(
  events: readonly ObservationEvent[],
  options: IdleGapAuditOptions = {}
): IdleGapAuditReport {
  const thresholdMs = options.thresholdMs ?? DEFAULT_THRESHOLD_MS;
  const criticalThresholdMs = options.criticalThresholdMs ?? thresholdMs * 3;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(thresholdMs, criticalThresholdMs, limit);

  const grouped = new Map<string, ObservationEvent[]>();
  let totalEvents = 0;
  let malformedTimestampCount = 0;

  for (const event of events) {
    if (options.traceId !== undefined && event.trace_id !== options.traceId) continue;
    totalEvents += 1;
    if (!Number.isFinite(Date.parse(event.at))) {
      malformedTimestampCount += 1;
      continue;
    }
    const bucket = grouped.get(event.trace_id) ?? [];
    bucket.push(event);
    grouped.set(event.trace_id, bucket);
  }

  const allIssues: IdleGapIssue[] = [];
  const traces: IdleGapTraceSummary[] = [];

  for (const [traceId, traceEvents] of grouped.entries()) {
    const sorted = [...traceEvents].sort(compareEventTime);
    let maxGapMs = 0;
    let traceIssueCount = 0;

    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const next = sorted[index];
      if (previous === undefined || next === undefined) continue;
      const previousAt = Date.parse(previous.at);
      const nextAt = Date.parse(next.at);
      const gapMs = Math.max(0, nextAt - previousAt);
      maxGapMs = Math.max(maxGapMs, gapMs);
      if (gapMs >= thresholdMs) {
        traceIssueCount += 1;
        allIssues.push({
          trace_id: traceId,
          severity: gapMs >= criticalThresholdMs ? "critical" : "warn",
          gap_ms: gapMs,
          previous_event_name: previous.name,
          previous_event_at: previous.at,
          next_event_name: next.name,
          next_event_at: next.at,
          session_id: next.session_id ?? previous.session_id,
          turn_id: next.turn_id ?? previous.turn_id
        });
      }
    }

    traces.push({
      trace_id: traceId,
      event_count: sorted.length,
      issue_count: traceIssueCount,
      max_gap_ms: maxGapMs,
      first_seen_at: sorted[0]?.at,
      last_seen_at: sorted[sorted.length - 1]?.at
    });
  }

  const sortedIssues = allIssues.sort((a, b) => {
    const byGap = b.gap_ms - a.gap_ms;
    if (byGap !== 0) return byGap;
    return a.trace_id.localeCompare(b.trace_id);
  });
  const visibleIssues = sortedIssues.slice(0, limit);

  return {
    threshold_ms: thresholdMs,
    critical_threshold_ms: criticalThresholdMs,
    total_events: totalEvents,
    malformed_timestamp_count: malformedTimestampCount,
    trace_count: grouped.size,
    issue_count: sortedIssues.length,
    omitted_issue_count: Math.max(0, sortedIssues.length - visibleIssues.length),
    traces: traces.sort((a, b) => b.max_gap_ms - a.max_gap_ms || a.trace_id.localeCompare(b.trace_id)),
    issues: visibleIssues
  };
}

export function formatIdleGapAudit(report: IdleGapAuditReport, label = "events"): string {
  const lines = [
    `SoulForge Idle Gap Audit — ${label}`,
    `Threshold: warn>=${String(report.threshold_ms)}ms critical>=${String(report.critical_threshold_ms)}ms`,
    `Events: total=${String(report.total_events)} malformed_timestamps=${String(report.malformed_timestamp_count)} traces=${String(report.trace_count)} issues=${String(report.issue_count)}`
  ];

  if (report.issues.length === 0) {
    lines.push("No idle gaps over threshold.");
    return lines.join("\n");
  }

  lines.push("Gaps:");
  for (const issue of report.issues) {
    const session = issue.session_id === undefined ? "" : ` session=${issue.session_id}`;
    const turn = issue.turn_id === undefined ? "" : ` turn=${issue.turn_id}`;
    lines.push(
      `- [${issue.severity}] trace=${issue.trace_id}${session}${turn} gap=${String(issue.gap_ms)}ms ${issue.previous_event_name} @ ${issue.previous_event_at} → ${issue.next_event_name} @ ${issue.next_event_at}`
    );
  }
  if (report.omitted_issue_count > 0) {
    lines.push(`... ${String(report.omitted_issue_count)} gap${report.omitted_issue_count === 1 ? "" : "s"} omitted by limit.`);
  }
  return lines.join("\n");
}

function compareEventTime(a: ObservationEvent, b: ObservationEvent): number {
  const byTime = Date.parse(a.at) - Date.parse(b.at);
  if (byTime !== 0) return byTime;
  return a.name.localeCompare(b.name);
}

function validateOptions(thresholdMs: number, criticalThresholdMs: number, limit: number): void {
  if (!Number.isFinite(thresholdMs) || thresholdMs <= 0) {
    throw new Error("Idle gap thresholdMs must be a positive number");
  }
  if (!Number.isFinite(criticalThresholdMs) || criticalThresholdMs < thresholdMs) {
    throw new Error("Idle gap criticalThresholdMs must be greater than or equal to thresholdMs");
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Idle gap limit must be a positive integer");
  }
}
