export type CoordinationMode = "point_to_point" | "broadcast" | "selector" | "round_robin" | "graph" | "swarm";

export type CoordinationModeCoverageIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_mode"
  | "unknown_mode"
  | "missing_expected_mode"
  | "undeclared_dispatch_mode"
  | "missing_participant_evidence"
  | "missing_selector_receipt"
  | "missing_graph_edge_evidence";

export interface CoordinationModeTraceEvent {
  readonly type?: string;
  readonly kind?: string;
  readonly event?: string;
  readonly mode?: string;
  readonly coordination_mode?: string;
  readonly coordinationMode?: string;
  readonly pattern?: string;
  readonly participants?: readonly unknown[];
  readonly specialists?: readonly unknown[];
  readonly agents?: readonly unknown[];
  readonly target?: string;
  readonly targets?: readonly unknown[];
  readonly topic?: string;
  readonly from?: string;
  readonly to?: string;
  readonly edges?: readonly unknown[];
  readonly receipt_id?: string;
  readonly receiptId?: string;
  readonly selector_receipt_id?: string;
  readonly selectorReceiptId?: string;
  readonly [key: string]: unknown;
}

export interface ExpectedCoordinationMode {
  readonly mode: CoordinationMode;
  readonly minEvents?: number;
  readonly description?: string;
}

export interface CoordinationModeCoverageOptions {
  readonly minScore?: number;
  readonly expectedModes?: readonly (CoordinationMode | ExpectedCoordinationMode)[];
  readonly allowUndeclaredDispatch?: boolean;
  readonly requireParticipantEvidence?: boolean;
  readonly requireSelectorReceipt?: boolean;
  readonly requireGraphEdgeEvidence?: boolean;
}

export interface CoordinationModeCoverageIssue {
  readonly code: CoordinationModeCoverageIssueCode;
  readonly detail: string;
  readonly index?: number;
  readonly mode?: string;
}

export interface CoordinationModeCoverageSignal {
  readonly mode: CoordinationMode;
  readonly declared_events: number;
  readonly dispatch_events: number;
  readonly expected_events: number;
  readonly passed: boolean;
}

export interface CoordinationModeCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly declared_mode_count: number;
  readonly dispatch_event_count: number;
  readonly expected_mode_count: number;
  readonly covered_mode_count: number;
  readonly signals: readonly CoordinationModeCoverageSignal[];
  readonly issues: readonly CoordinationModeCoverageIssue[];
}

type ParsedTrace = { readonly events: readonly CoordinationModeTraceEvent[]; readonly issues: readonly CoordinationModeCoverageIssue[] };
type ExpectedMode = { readonly mode: CoordinationMode; readonly minEvents: number };
const VALID_MODES = new Set<CoordinationMode>(["point_to_point", "broadcast", "selector", "round_robin", "graph", "swarm"]);

/**
 * Scores whether a multi-agent trace named its coordination pattern before dispatch.
 *
 * Inspired by AutoGen's named team modes, this scorer fails closed when a trace
 * dispatches to specialists without declaring whether it is point-to-point,
 * broadcast/pub-sub, selector, round-robin, graph, or swarm coordination. It also
 * checks the replay evidence that matters for each mode: participants/targets,
 * selector receipts, and graph edges.
 */
export function scoreCoordinationModeCoverage(
  trace: string | readonly CoordinationModeTraceEvent[] | readonly unknown[],
  options: CoordinationModeCoverageOptions = {}
): CoordinationModeCoverageReport {
  const minScore = options.minScore ?? 1;
  const expectedModes = normalizeExpectedModes(options.expectedModes ?? []);
  const allowUndeclaredDispatch = options.allowUndeclaredDispatch ?? false;
  const requireParticipantEvidence = options.requireParticipantEvidence ?? true;
  const requireSelectorReceipt = options.requireSelectorReceipt ?? true;
  const requireGraphEdgeEvidence = options.requireGraphEdgeEvidence ?? true;
  const parsed = parseTrace(trace);
  const issues: CoordinationModeCoverageIssue[] = [...parsed.issues];

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
  }

  const declaredCounts = new Map<CoordinationMode, number>();
  const dispatchCounts = new Map<CoordinationMode, number>();
  let dispatchEventCount = 0;

  for (const [index, event] of parsed.events.entries()) {
    const modeText = extractModeText(event);
    const mode = normalizeMode(modeText);
    const declares = isDeclarationEvent(event);
    const dispatches = isDispatchEvent(event);

    if ((declares || dispatches) && modeText === undefined) {
      issues.push({ code: "missing_mode", detail: `coordination event at index ${String(index)} has no mode`, index });
      continue;
    }
    if ((declares || dispatches) && mode === undefined) {
      issues.push({ code: "unknown_mode", detail: `coordination mode '${modeText ?? ""}' is not recognized`, index, mode: modeText ?? "" });
      continue;
    }
    if (mode === undefined) continue;

    if (declares) declaredCounts.set(mode, (declaredCounts.get(mode) ?? 0) + 1);
    if (dispatches) {
      dispatchEventCount += 1;
      dispatchCounts.set(mode, (dispatchCounts.get(mode) ?? 0) + 1);
      if (!allowUndeclaredDispatch && (declaredCounts.get(mode) ?? 0) === 0) {
        issues.push({ code: "undeclared_dispatch_mode", detail: `dispatch used ${mode} before a declaration event`, index, mode });
      }
      if (requireParticipantEvidence && !hasParticipantEvidence(event, mode)) {
        issues.push({ code: "missing_participant_evidence", detail: `${mode} dispatch has no participant/target/topic evidence`, index, mode });
      }
      if (requireSelectorReceipt && mode === "selector" && !hasText(event.selector_receipt_id) && !hasText(event.selectorReceiptId) && !hasText(event.receipt_id) && !hasText(event.receiptId)) {
        issues.push({ code: "missing_selector_receipt", detail: "selector dispatch has no replayable selector receipt", index, mode });
      }
      if (requireGraphEdgeEvidence && mode === "graph" && !hasGraphEvidence(event)) {
        issues.push({ code: "missing_graph_edge_evidence", detail: "graph dispatch has no from/to or edge evidence", index, mode });
      }
    }
  }

  const declaredModeCount = declaredCounts.size;
  const signals: CoordinationModeCoverageSignal[] = [];
  for (const expected of expectedModes) {
    const declared = declaredCounts.get(expected.mode) ?? 0;
    const dispatched = dispatchCounts.get(expected.mode) ?? 0;
    const observed = declared + dispatched;
    const passed = observed >= expected.minEvents;
    signals.push({ mode: expected.mode, declared_events: declared, dispatch_events: dispatched, expected_events: expected.minEvents, passed });
    if (!passed) {
      issues.push({ code: "missing_expected_mode", detail: `${expected.mode} observed ${String(observed)}/${String(expected.minEvents)} event(s)`, mode: expected.mode });
    }
  }

  const structuralChecks = Math.max(1, dispatchEventCount * 2 + declaredModeCount);
  const structuralFailures = issues.filter((issue) => issue.code !== "empty_trace" && issue.code !== "missing_expected_mode").length;
  const structuralScore = Math.max(0, 1 - structuralFailures / structuralChecks);
  const expectedScore = signals.length === 0 ? 1 : signals.filter((signal) => signal.passed).length / signals.length;
  const score = round(Math.min(structuralScore, expectedScore));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    declared_mode_count: declaredModeCount,
    dispatch_event_count: dispatchEventCount,
    expected_mode_count: expectedModes.length,
    covered_mode_count: signals.filter((signal) => signal.passed).length,
    signals,
    issues
  };
}

function parseTrace(trace: string | readonly CoordinationModeTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { events: trace.filter(isRecord).map((event) => event as CoordinationModeTraceEvent), issues: [] };
  }
  const events: CoordinationModeTraceEvent[] = [];
  const issues: CoordinationModeCoverageIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as CoordinationModeTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

function normalizeExpectedModes(modes: readonly (CoordinationMode | ExpectedCoordinationMode)[]): readonly ExpectedMode[] {
  const seen = new Set<CoordinationMode>();
  return modes.map((entry) => {
    const mode = typeof entry === "string" ? entry : entry.mode;
    if (!VALID_MODES.has(mode)) throw new Error(`coordination mode '${mode}' is not supported`);
    const minEvents = typeof entry === "string" ? 1 : entry.minEvents ?? 1;
    if (!Number.isInteger(minEvents) || minEvents <= 0) throw new Error(`coordination mode '${mode}' minEvents must be a positive integer`);
    if (seen.has(mode)) throw new Error(`coordination mode '${mode}' is duplicated`);
    seen.add(mode);
    return { mode, minEvents };
  });
}

function isDeclarationEvent(event: CoordinationModeTraceEvent): boolean {
  const tag = eventTag(event);
  return tag === "coordination_mode" || tag === "coordination_mode_declared" || tag === "team_mode" || tag === "team_pattern";
}

function isDispatchEvent(event: CoordinationModeTraceEvent): boolean {
  const tag = eventTag(event);
  return tag.includes("dispatch") || tag.includes("handoff") || tag.includes("publish") || tag.includes("route") || tag.includes("speaker_selected");
}

function extractModeText(event: CoordinationModeTraceEvent): string | undefined {
  return textFrom(event.coordination_mode) ?? textFrom(event.coordinationMode) ?? textFrom(event.mode) ?? textFrom(event.pattern);
}

function normalizeMode(value: string | undefined): CoordinationMode | undefined {
  if (value === undefined) return undefined;
  const normalized = value.toLowerCase().replace(/[\s.-]+/gu, "_").replace(/^pub_sub$/u, "broadcast").replace(/^point_to_point_handoff$/u, "point_to_point").replace(/^roundrobin$/u, "round_robin");
  return VALID_MODES.has(normalized as CoordinationMode) ? normalized as CoordinationMode : undefined;
}

function hasParticipantEvidence(event: CoordinationModeTraceEvent, mode: CoordinationMode): boolean {
  if (mode === "broadcast" && hasText(event.topic)) return true;
  if (hasText(event.target)) return true;
  if (Array.isArray(event.targets) && event.targets.length > 0) return true;
  if (Array.isArray(event.participants) && event.participants.length > 0) return true;
  if (Array.isArray(event.specialists) && event.specialists.length > 0) return true;
  return Array.isArray(event.agents) && event.agents.length > 0;
}

function hasGraphEvidence(event: CoordinationModeTraceEvent): boolean {
  return (hasText(event.from) && hasText(event.to)) || (Array.isArray(event.edges) && event.edges.length > 0);
}

function eventTag(event: CoordinationModeTraceEvent): string {
  return (textFrom(event.kind) ?? textFrom(event.type) ?? textFrom(event.event) ?? "").toLowerCase().replace(/[\s.-]+/gu, "_");
}

function hasText(value: unknown): boolean {
  return textFrom(value) !== undefined;
}

function textFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
