import type { SoulMetadata } from "../src/types.js";

export type StateWriteTraceEvent =
  | string
  | {
      readonly type?: string;
      readonly event?: string;
      readonly name?: string;
      readonly key?: unknown;
      readonly state_key?: unknown;
      readonly stateKey?: unknown;
      readonly path?: unknown;
      readonly writes?: unknown;
      readonly output?: unknown;
      readonly content?: unknown;
      readonly [key: string]: unknown;
    };

export type StateWriteCoverageIssueCode =
  | "malformed_jsonl"
  | "no_required_keys"
  | "missing_state_write"
  | "unknown_state_write";

export interface StateWriteCoverageIssue {
  readonly code: StateWriteCoverageIssueCode;
  readonly line?: number;
  readonly event_index?: number;
  readonly key?: string;
  readonly detail: string;
}

export interface StateWriteCoverageOptions {
  /** Explicit keys expected to be written. Defaults to state_schema/state_keys_written parsed from the soul. */
  readonly requiredKeys?: readonly string[];
  /** Minimum score required to pass. Defaults to 1. */
  readonly minScore?: number;
  /** Penalize writes to keys not declared by the soul/golden. Defaults true. */
  readonly failOnUnknownWrites?: boolean;
}

export interface StateWriteCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly required_keys: readonly string[];
  readonly written_keys: readonly string[];
  readonly missing_keys: readonly string[];
  readonly unknown_keys: readonly string[];
  readonly issues: readonly StateWriteCoverageIssue[];
}

const DEFAULT_MIN_SCORE = 1;
const WRITE_EVENT_PATTERN = /(?:^|[_:-])(state|memory|checkpoint)[_-]?(write|put|set|save|persist|upsert)(?:$|[_:-])/iu;

export function scoreStateWriteCoverage(
  soul: SoulMetadata,
  trace: string | readonly StateWriteTraceEvent[],
  options: StateWriteCoverageOptions = {}
): StateWriteCoverageReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const failOnUnknownWrites = options.failOnUnknownWrites ?? true;
  const requiredKeys = normalizeKeys(options.requiredKeys ?? extractRequiredStateKeys(soul));
  const { events, parseIssues } = parseTrace(trace);
  const issues: StateWriteCoverageIssue[] = [...parseIssues];

  const writeObservations = events.flatMap((event, index) => extractWrittenKeys(event).map((key) => ({ key, index })));
  const writtenKeys = normalizeKeys(writeObservations.map((item) => item.key));

  if (requiredKeys.length === 0) {
    issues.push({ code: "no_required_keys", detail: "No state_schema/state_keys_written keys were declared or supplied." });
  }

  const requiredSet = new Set(requiredKeys);
  const writtenSet = new Set(writtenKeys);
  const missingKeys = requiredKeys.filter((key) => !writtenSet.has(key));
  const unknownKeys = writtenKeys.filter((key) => requiredKeys.length > 0 && !requiredSet.has(key));

  for (const key of missingKeys) {
    issues.push({ code: "missing_state_write", key, detail: `Required state key was not written: ${key}` });
  }

  if (failOnUnknownWrites) {
    for (const key of unknownKeys) {
      const observation = writeObservations.find((item) => item.key === key);
      issues.push({
        code: "unknown_state_write",
        key,
        ...(observation !== undefined ? { event_index: observation.index } : {}),
        detail: `Trace wrote undeclared state key: ${key}`
      });
    }
  }

  const coverage = requiredKeys.length === 0 ? 0 : (requiredKeys.length - missingKeys.length) / requiredKeys.length;
  const unknownPenalty = failOnUnknownWrites ? unknownKeys.length * 0.2 : 0;
  const parsePenalty = parseIssues.length * 0.25;
  const score = round(Math.max(0, coverage - unknownPenalty - parsePenalty));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    required_keys: requiredKeys,
    written_keys: writtenKeys,
    missing_keys: missingKeys,
    unknown_keys: unknownKeys,
    issues
  };
}

export function extractRequiredStateKeys(soul: Pick<SoulMetadata, "content">): readonly string[] {
  const frontmatter = extractFrontmatter(soul.content);
  if (frontmatter.length === 0) return [];
  return normalizeKeys([...extractMappingKeys(frontmatter, "state_schema"), ...extractListValues(frontmatter, "state_keys_written")]);
}

function parseTrace(trace: string | readonly StateWriteTraceEvent[]): {
  readonly events: readonly StateWriteTraceEvent[];
  readonly parseIssues: readonly StateWriteCoverageIssue[];
} {
  if (typeof trace !== "string") return { events: trace, parseIssues: [] };
  const events: StateWriteTraceEvent[] = [];
  const parseIssues: StateWriteCoverageIssue[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    try {
      events.push(JSON.parse(trimmed) as StateWriteTraceEvent);
    } catch {
      parseIssues.push({ code: "malformed_jsonl", line: index + 1, detail: "Line is not valid JSON and was ignored." });
    }
  });
  return { events, parseIssues };
}

function extractWrittenKeys(event: StateWriteTraceEvent): readonly string[] {
  if (typeof event === "string") return [];
  const typeValue = event.type ?? event.event ?? event.name ?? "";
  const type = typeof typeValue === "string" ? typeValue : String(typeValue);
  const directKeys = [event.state_key, event.stateKey, event.key, event.path].flatMap(asKeyList);
  const nestedKeys = [event.writes, event.output, event.content].flatMap(extractKeysFromUnknown);

  if (directKeys.length > 0) return normalizeKeys(directKeys);
  if (!WRITE_EVENT_PATTERN.test(type)) return [];
  return normalizeKeys(nestedKeys);
}

function extractKeysFromUnknown(value: unknown): readonly string[] {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(extractKeysFromUnknown);
  if (typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const explicit = [record["state_key"], record["stateKey"], record["key"], record["path"], record["name"]].flatMap(asKeyList);
  if (explicit.length > 0) return explicit;
  return Object.keys(record);
}

function asKeyList(value: unknown): readonly string[] {
  if (typeof value === "string" && value.trim().length > 0) return [value];
  if (Array.isArray(value)) return value.flatMap(asKeyList);
  return [];
}

function extractFrontmatter(content: string): readonly string[] {
  const lines = content.split(/\r?\n/u);
  if (lines[0]?.trim() !== "---") return [];
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  return end > 0 ? lines.slice(1, end) : [];
}

function extractMappingKeys(lines: readonly string[], field: string): readonly string[] {
  const start = lines.findIndex((line) => line.trim() === `${field}:`);
  if (start < 0) return [];
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line)) break;
    const match = line.match(/^\s{2,}([A-Za-z0-9_:-]+)\s*:/u);
    if (match?.[1] !== undefined) keys.push(match[1]);
  }
  return keys;
}

function extractListValues(lines: readonly string[], field: string): readonly string[] {
  const start = lines.findIndex((line) => line.trim() === `${field}:`);
  if (start < 0) return [];
  const values: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line)) break;
    const match = line.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$/u);
    if (match?.[1] !== undefined) values.push(match[1].trim());
  }
  return values;
}

function normalizeKeys(keys: readonly string[]): readonly string[] {
  return [...new Set(keys.map((key) => key.trim()).filter((key) => key.length > 0))].sort();
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
