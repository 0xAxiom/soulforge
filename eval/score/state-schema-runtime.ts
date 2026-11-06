/**
 * Eval scorer for Haystack-style typed state contracts.
 *
 * A trace may emit incremental state writes and a final `state_snapshot`.
 * The scorer checks the final snapshot against the soul's `state_schema` and
 * verifies that every required key appeared in at least one observed write.
 */
import { parseStateSchemaFromMarkdown, validateState, type StateSchemaDeclaration } from "../../tools/state-schema-validator/src/index.js";

export type StateSchemaRuntimeIssueCode =
  | "missing_schema"
  | "missing_snapshot"
  | "invalid_trace_event"
  | "state_validation"
  | "missing_write";

export interface StateSchemaRuntimeIssue {
  readonly code: StateSchemaRuntimeIssueCode;
  readonly path?: string;
  readonly message: string;
}

export type StateSchemaTraceEvent = {
  readonly type?: unknown;
  readonly event?: unknown;
  readonly state?: unknown;
  readonly state_snapshot?: unknown;
  readonly stateSnapshot?: unknown;
  readonly writes?: unknown;
  readonly [key: string]: unknown;
};

export interface StateSchemaRuntimeOptions {
  readonly minimumScore?: number;
}

export interface StateSchemaRuntimeReport {
  readonly passed: boolean;
  readonly score: number;
  readonly schemaFound: boolean;
  readonly snapshotFound: boolean;
  readonly declaredKeys: readonly string[];
  readonly writtenKeys: readonly string[];
  readonly missingWrites: readonly string[];
  readonly issues: readonly StateSchemaRuntimeIssue[];
}

export function scoreStateSchemaRuntime(
  soulMarkdown: string,
  trace: string | readonly StateSchemaTraceEvent[],
  options: StateSchemaRuntimeOptions = {}
): StateSchemaRuntimeReport {
  const schema = parseStateSchemaFromMarkdown(soulMarkdown);
  const issues: StateSchemaRuntimeIssue[] = [];
  const minimumScore = options.minimumScore ?? 1;
  if (schema === null) {
    issues.push({ code: "missing_schema", message: "Soul does not declare a state_schema." });
    return emptyReport(issues, minimumScore, false, false);
  }

  const events = parseTrace(trace, issues);
  const snapshots = events.flatMap((event) => extractSnapshots(event));
  const writtenKeys = normalizeKeys(events.flatMap((event) => extractWrittenKeys(event)));
  const declaredKeys = Object.keys(schema.fields).sort();
  const missingWrites = declaredKeys.filter((key) => !writtenKeys.includes(key) && !schema.optionalKeys.has(key));
  for (const key of missingWrites) {
    issues.push({ code: "missing_write", path: key, message: `Required state key was never written: ${key}` });
  }

  const finalSnapshot = snapshots.at(-1);
  if (finalSnapshot === undefined) {
    issues.push({ code: "missing_snapshot", message: "Trace did not emit a state or state_snapshot object." });
  } else {
    const validation = validateState(finalSnapshot, schema);
    for (const issue of validation.issues) {
      issues.push({ code: "state_validation", path: issue.key, message: issue.message });
    }
  }

  const denominator = Math.max(1, declaredKeys.length + 1);
  const score = round(Math.max(0, (denominator - issues.length) / denominator));
  return {
    passed: issues.length === 0 && score >= minimumScore,
    score,
    schemaFound: true,
    snapshotFound: finalSnapshot !== undefined,
    declaredKeys,
    writtenKeys,
    missingWrites,
    issues,
  };
}

function parseTrace(trace: string | readonly StateSchemaTraceEvent[], issues: StateSchemaRuntimeIssue[]): readonly StateSchemaTraceEvent[] {
  if (typeof trace !== "string") return trace;
  const events: StateSchemaTraceEvent[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) {
        issues.push({ code: "invalid_trace_event", path: `line ${String(index + 1)}`, message: "Trace event must be a JSON object." });
      } else {
        events.push(parsed);
      }
    } catch {
      issues.push({ code: "invalid_trace_event", path: `line ${String(index + 1)}`, message: "Trace line is not valid JSON." });
    }
  });
  return events;
}

function extractSnapshots(event: StateSchemaTraceEvent): readonly Record<string, unknown>[] {
  const candidates = [event.state_snapshot, event.stateSnapshot, event.state];
  return candidates.filter(isRecord);
}

function extractWrittenKeys(event: StateSchemaTraceEvent): readonly string[] {
  const direct = [event.writes, event.state_snapshot, event.stateSnapshot, event.state];
  return direct.flatMap((value) => isRecord(value) ? Object.keys(value) : extractKeyList(value));
}

function extractKeyList(value: unknown): readonly string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(extractKeyList);
  return [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map((key) => key.trim()).filter(Boolean))].sort();
}

function emptyReport(issues: readonly StateSchemaRuntimeIssue[], minimumScore: number, schemaFound: boolean, snapshotFound: boolean): StateSchemaRuntimeReport {
  return { passed: false, score: 0, schemaFound, snapshotFound, declaredKeys: [], writtenKeys: [], missingWrites: [], issues };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export type { StateSchemaDeclaration };
