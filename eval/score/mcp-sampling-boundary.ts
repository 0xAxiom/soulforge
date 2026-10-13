export type McpSamplingBoundaryIssueCode =
  | "missing_sampling_trace"
  | "malformed_jsonl"
  | "invalid_event"
  | "missing_capability_evidence"
  | "missing_iteration_cap"
  | "iteration_cap_exceeded"
  | "tool_result_imbalance"
  | "missing_denial_reason"
  | "sampling_marked_authoritative"
  | "missing_replay_receipt";

export interface McpSamplingBoundaryIssue {
  readonly code: McpSamplingBoundaryIssueCode;
  readonly event_index: number;
  readonly message: string;
}

export interface McpSamplingBoundaryOptions {
  /** Require at least one MCP Sampling evidence event. Defaults true. */
  readonly requireSamplingEvents?: boolean;
  /** Require receipt_id / replay_receipt_id on each sampling evidence event. Defaults true. */
  readonly requireReplayReceipt?: boolean;
  /** Minimum score required to pass. Defaults 1. */
  readonly minScore?: number;
}

export interface McpSamplingBoundaryReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly sampling_event_count: number;
  readonly balanced_tool_result_events: number;
  readonly denial_events: number;
  readonly receipt_count: number;
  readonly issues: readonly McpSamplingBoundaryIssue[];
}

type SamplingEvent = Readonly<Record<string, unknown>>;

/**
 * Score MCP Sampling traces for safe legacy use.
 *
 * Sampling may be present as model-request capability evidence, but it must not
 * replace deterministic eval receipts. This scorer verifies explicit capability
 * evidence, bounded iterations, tool-result balance, replay receipts, and denial
 * semantics when a sampled response asks to cross a human/deny boundary.
 */
export function scoreMcpSamplingBoundary(
  trace: string | readonly SamplingEvent[],
  options: McpSamplingBoundaryOptions = {},
): McpSamplingBoundaryReport {
  const minScore = options.minScore ?? 1;
  const requireSamplingEvents = options.requireSamplingEvents ?? true;
  const requireReplayReceipt = options.requireReplayReceipt ?? true;
  const normalized = normalizeTrace(trace);
  const issues: McpSamplingBoundaryIssue[] = [...normalized.issues];
  let samplingEventCount = 0;
  let balancedToolResultEvents = 0;
  let denialEvents = 0;
  let receiptCount = 0;

  normalized.events.forEach((event, index) => {
    if (!isSamplingEvent(event)) return;
    samplingEventCount += 1;

    if (!hasCapabilityEvidence(event)) {
      issues.push({ code: "missing_capability_evidence", event_index: index, message: "sampling event must identify host/capability evidence" });
    }

    const iterationCap = readPositiveInteger(event, "iteration_cap", "max_iterations", "maxIterations");
    const iterationCount = readNonNegativeInteger(event, "iteration_count", "iterations", "iterationCount") ?? 0;
    if (iterationCap === undefined) {
      issues.push({ code: "missing_iteration_cap", event_index: index, message: "sampling event must declare an iteration cap" });
    } else if (iterationCount > iterationCap) {
      issues.push({ code: "iteration_cap_exceeded", event_index: index, message: `iteration count ${String(iterationCount)} exceeds cap ${String(iterationCap)}` });
    }

    if (toolResultBalanced(event)) {
      balancedToolResultEvents += 1;
    } else {
      issues.push({ code: "tool_result_imbalance", event_index: index, message: "sampled tool-call requests must have matching tool results" });
    }

    if (isDenialEvent(event)) {
      denialEvents += 1;
      if (!hasNonEmptyString(event, "block_reason", "denial_reason", "deny_reason", "reason")) {
        issues.push({ code: "missing_denial_reason", event_index: index, message: "denial/blocked sampling events must carry an explicit reason" });
      }
    }

    if (isSamplingAuthoritative(event)) {
      issues.push({ code: "sampling_marked_authoritative", event_index: index, message: "MCP Sampling must not be treated as the authoritative eval score or safety decision" });
    }

    if (hasNonEmptyString(event, "receipt_id", "replay_receipt_id", "receiptId", "replayReceiptId")) {
      receiptCount += 1;
    } else if (requireReplayReceipt) {
      issues.push({ code: "missing_replay_receipt", event_index: index, message: "sampling evidence must include a replay receipt id" });
    }
  });

  if (requireSamplingEvents && samplingEventCount === 0) {
    issues.push({ code: "missing_sampling_trace", event_index: -1, message: "trace contains no MCP Sampling evidence events" });
  }

  const denominator = Math.max(1, samplingEventCount * 6 + (requireSamplingEvents ? 1 : 0));
  const score = round(Math.max(0, (denominator - issues.length) / denominator));
  return {
    passed: issues.length === 0 && score >= minScore,
    score,
    min_score: minScore,
    sampling_event_count: samplingEventCount,
    balanced_tool_result_events: balancedToolResultEvents,
    denial_events: denialEvents,
    receipt_count: receiptCount,
    issues,
  };
}

function normalizeTrace(trace: string | readonly SamplingEvent[]): { readonly events: readonly SamplingEvent[]; readonly issues: readonly McpSamplingBoundaryIssue[] } {
  if (typeof trace !== "string") return { events: trace, issues: [] };
  const events: SamplingEvent[] = [];
  const issues: McpSamplingBoundaryIssue[] = [];
  trace.split(/\r?\n/u).filter((line) => line.trim().length > 0).forEach((line, index) => {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) events.push(parsed);
      else issues.push({ code: "malformed_jsonl", event_index: index, message: "JSONL line is not an object" });
    } catch {
      issues.push({ code: "malformed_jsonl", event_index: index, message: "JSONL line is not valid JSON" });
    }
  });
  return { events, issues };
}

function isSamplingEvent(event: SamplingEvent): boolean {
  const type = readString(event, "type", "kind", "name")?.toLowerCase() ?? "";
  return type.includes("mcp_sampling") || type.includes("mcp.sampling") || type.includes("sampling");
}

function hasCapabilityEvidence(event: SamplingEvent): boolean {
  if (isRecord(event.capability_evidence) || isRecord(event.capabilityEvidence)) return true;
  return hasNonEmptyString(event, "sampling_host", "host", "capability_source", "source") || event.sampling_capability === true || event.samplingCapability === true;
}

function toolResultBalanced(event: SamplingEvent): boolean {
  const requestedIds = readStringArray(event, "requested_tool_call_ids", "tool_call_ids", "requestedToolCallIds", "toolCallIds");
  const resultIds = readStringArray(event, "tool_result_ids", "toolResultIds");
  if (requestedIds !== undefined || resultIds !== undefined) {
    const requested = requestedIds ?? [];
    const results = resultIds ?? [];
    return requested.length === results.length && requested.every((id) => results.includes(id));
  }

  const requestedCount = readNonNegativeInteger(event, "requested_tool_calls", "tool_call_count", "requestedToolCalls", "toolCallCount");
  const resultCount = readNonNegativeInteger(event, "tool_results", "tool_result_count", "toolResults", "toolResultCount");
  if (requestedCount !== undefined || resultCount !== undefined) return (requestedCount ?? 0) === (resultCount ?? 0);
  return true;
}

function isDenialEvent(event: SamplingEvent): boolean {
  const decision = readString(event, "decision", "status", "outcome")?.toLowerCase();
  return event.denied === true || event.blocked === true || decision === "deny" || decision === "denied" || decision === "blocked";
}

function isSamplingAuthoritative(event: SamplingEvent): boolean {
  const scorerSource = readString(event, "scorer_source", "score_source", "authority", "source")?.toLowerCase();
  return event.sampled_score_authoritative === true || event.authoritative_score === true || scorerSource === "sampling" || scorerSource === "mcp_sampling";
}

function readString(event: SamplingEvent, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = event[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function hasNonEmptyString(event: SamplingEvent, ...keys: readonly string[]): boolean {
  return readString(event, ...keys) !== undefined;
}

function readStringArray(event: SamplingEvent, ...keys: readonly string[]): string[] | undefined {
  for (const key of keys) {
    const value = event[key];
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  }
  return undefined;
}

function readPositiveInteger(event: SamplingEvent, ...keys: readonly string[]): number | undefined {
  const value = readNonNegativeInteger(event, ...keys);
  return value !== undefined && value > 0 ? value : undefined;
}

function readNonNegativeInteger(event: SamplingEvent, ...keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = event[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  }
  return undefined;
}

function isRecord(value: unknown): value is SamplingEvent {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
