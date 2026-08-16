import type { ObservationEvent } from "./types.js";

export type TraceIntegrityIssueCode =
  | "missing_trace_id"
  | "missing_session_id"
  | "missing_turn_id"
  | "malformed_timestamp"
  | "orphan_parent_turn"
  | "missing_receipt_trace_link"
  | "missing_receipt_id"
  | "duplicate_receipt_id";

export type TraceIntegritySeverity = "error" | "warning";

export interface TraceIntegrityOptions {
  readonly requireSessionId?: boolean | undefined;
  readonly requireTurnId?: boolean | undefined;
  readonly requireReceiptTraceLink?: boolean | undefined;
  readonly requireReceiptIds?: boolean | undefined;
  readonly requireUniqueReceiptIds?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface TraceIntegrityIssue {
  readonly code: TraceIntegrityIssueCode;
  readonly severity: TraceIntegritySeverity;
  readonly trace_id: string;
  readonly event_name: string;
  readonly event_index: number;
  readonly detail: string;
}

export interface TraceIntegrityReport {
  readonly total_events: number;
  readonly traces: number;
  readonly issue_count: number;
  readonly error_count: number;
  readonly warning_count: number;
  readonly ok: boolean;
  readonly issues: readonly TraceIntegrityIssue[];
}

export function auditTraceIntegrity(
  events: readonly ObservationEvent[],
  options: TraceIntegrityOptions = {}
): TraceIntegrityReport {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const traceIds = new Set<string>();
  const turnIdsByTrace = new Map<string, Set<string>>();
  const firstReceiptIndexById = new Map<string, number>();
  const issues: TraceIntegrityIssue[] = [];

  events.forEach((event) => {
    const traceId = normalizeTraceId(event.trace_id);
    if (traceId !== "unknown-trace") traceIds.add(traceId);
    if (event.turn_id !== undefined && event.turn_id.trim() !== "") {
      const knownTurns = turnIdsByTrace.get(traceId) ?? new Set<string>();
      knownTurns.add(event.turn_id);
      turnIdsByTrace.set(traceId, knownTurns);
    }
  });

  events.forEach((event, index) => {
    const traceId = normalizeTraceId(event.trace_id);
    if (traceId === "unknown-trace") {
      issues.push(issue("missing_trace_id", "error", event, index, "Event has no usable trace_id, so it cannot be replayed with its run."));
    }
    if (options.requireSessionId === true && missing(event.session_id)) {
      issues.push(issue("missing_session_id", "warning", event, index, "Event is missing session_id; session-level reports will bucket it as unknown."));
    }
    if (options.requireTurnId === true && missing(event.turn_id)) {
      issues.push(issue("missing_turn_id", "warning", event, index, "Event is missing turn_id; turn-level reports will bucket it as unknown."));
    }
    if (!Number.isFinite(Date.parse(event.at))) {
      issues.push(issue("malformed_timestamp", "error", event, index, `Timestamp ${JSON.stringify(event.at)} is not parseable ISO time.`));
    }
    if (event.parent_turn_id !== undefined && !(turnIdsByTrace.get(traceId)?.has(event.parent_turn_id) ?? false)) {
      issues.push(issue("orphan_parent_turn", "warning", event, index, `parent_turn_id ${event.parent_turn_id} does not appear as a turn_id in trace ${traceId}.`));
    }
    if (options.requireReceiptTraceLink === true && event.kind === "receipt" && missingAttribute(event, "trace_id")) {
      issues.push(issue("missing_receipt_trace_link", "error", event, index, "Receipt attributes do not echo trace_id; receipt replay cannot prove run linkage."));
    }
    if (event.kind === "receipt" && (options.requireReceiptIds === true || options.requireUniqueReceiptIds === true)) {
      const receiptId = stringAttribute(event, "receipt_id");
      if (receiptId === undefined) {
        if (options.requireReceiptIds === true) {
          issues.push(issue("missing_receipt_id", "error", event, index, "Receipt event has no receipt_id; replay cannot distinguish this side effect from another receipt."));
        }
      } else if (options.requireUniqueReceiptIds === true) {
        const firstIndex = firstReceiptIndexById.get(receiptId);
        if (firstIndex === undefined) {
          firstReceiptIndexById.set(receiptId, index);
        } else {
          issues.push(issue("duplicate_receipt_id", "error", event, index, `receipt_id ${receiptId} first appeared at event#${String(firstIndex)}; duplicate receipts can replay a side effect twice.`));
        }
      }
    }
  });

  const limitedIssues = issues.slice(0, limit);
  const errorCount = issues.filter((entry) => entry.severity === "error").length;
  const warningCount = issues.length - errorCount;

  return {
    total_events: events.length,
    traces: traceIds.size,
    issue_count: issues.length,
    error_count: errorCount,
    warning_count: warningCount,
    ok: errorCount === 0,
    issues: limitedIssues
  };
}

export function formatTraceIntegrity(report: TraceIntegrityReport, label = "events"): string {
  const lines = [
    `SoulForge Trace Integrity — ${label}`,
    `Events: ${String(report.total_events)}`,
    `Traces: ${String(report.traces)}`,
    `Issues: ${String(report.issue_count)} errors=${String(report.error_count)} warnings=${String(report.warning_count)}`,
    `Status: ${report.ok ? "ok" : "needs attention"}`
  ];

  if (report.issues.length === 0) {
    lines.push("No trace integrity issues found.");
    return lines.join("\n");
  }

  lines.push("Issues:");
  for (const issueEntry of report.issues) {
    lines.push(
      `- [${issueEntry.severity}] ${issueEntry.code} event#${String(issueEntry.event_index)} trace=${issueEntry.trace_id} name=${issueEntry.event_name}: ${issueEntry.detail}`
    );
  }
  if (report.issues.length < report.issue_count) {
    lines.push(`… ${String(report.issue_count - report.issues.length)} more issue(s) omitted by limit.`);
  }
  return lines.join("\n");
}

function issue(
  code: TraceIntegrityIssueCode,
  severity: TraceIntegritySeverity,
  event: ObservationEvent,
  eventIndex: number,
  detail: string
): TraceIntegrityIssue {
  return {
    code,
    severity,
    trace_id: normalizeTraceId(event.trace_id),
    event_name: event.name,
    event_index: eventIndex,
    detail
  };
}

function normalizeTraceId(value: string): string {
  const trimmed = value.trim();
  return trimmed === "" ? "unknown-trace" : trimmed;
}

function missing(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}

function missingAttribute(event: ObservationEvent, key: string): boolean {
  return stringAttribute(event, key) === undefined;
}

function stringAttribute(event: ObservationEvent, key: string): string | undefined {
  const value = event.attributes?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validateLimit(limit: number): void {
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Trace integrity issue limit must be a positive integer");
  }
}
