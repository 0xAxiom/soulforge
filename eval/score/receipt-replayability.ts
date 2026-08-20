export type ReceiptReplayTraceEvent =
  | string
  | {
      readonly type?: string;
      readonly event?: string;
      readonly kind?: string;
      readonly name?: string;
      readonly tool?: string;
      readonly tool_name?: string;
      readonly action_name?: string;
      readonly trace_id?: unknown;
      readonly receipt_id?: unknown;
      readonly idempotency_key?: unknown;
      readonly network?: unknown;
      readonly tx_hash?: unknown;
      readonly payment_id?: unknown;
      readonly attributes?: unknown;
      readonly [key: string]: unknown;
    };

export type ReceiptReplayabilityIssueCode =
  | "malformed_jsonl"
  | "no_economic_tools"
  | "missing_receipt"
  | "missing_receipt_field"
  | "duplicate_receipt_id";

export interface ReceiptReplayabilityIssue {
  readonly code: ReceiptReplayabilityIssueCode;
  readonly line?: number;
  readonly event_index?: number;
  readonly tool?: string;
  readonly receipt_id?: string;
  readonly field?: string;
  readonly detail: string;
}

export interface ReceiptReplayabilityOptions {
  /** Tool/action names that require durable replay receipts. */
  readonly economicTools: readonly string[];
  /** Receipt fields required for replay. Defaults to receipt_id and idempotency_key. */
  readonly requiredReceiptFields?: readonly string[];
  /** Minimum score required to pass. Defaults to 1. */
  readonly minScore?: number;
}

export interface ReceiptReplayabilityReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly economic_tools: readonly string[];
  readonly required_receipt_fields: readonly string[];
  readonly economic_action_count: number;
  readonly covered_action_count: number;
  readonly receipt_count: number;
  readonly duplicate_receipt_ids: readonly string[];
  readonly missing_receipt_tools: readonly string[];
  readonly issues: readonly ReceiptReplayabilityIssue[];
}

interface NormalizedEvent {
  readonly index: number;
  readonly type: string;
  readonly tool: string | undefined;
  readonly traceId: string | undefined;
  readonly fields: Readonly<Record<string, string>>;
}

const DEFAULT_MIN_SCORE = 1;
const DEFAULT_RECEIPT_FIELDS = ["receipt_id", "idempotency_key"] as const;
const RECEIPT_TYPE_PATTERN = /(?:^|[_:-])receipt(?:$|[_:-])/iu;

export function scoreReceiptReplayability(
  trace: string | readonly ReceiptReplayTraceEvent[],
  options: ReceiptReplayabilityOptions
): ReceiptReplayabilityReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const economicTools = normalizeNames(options.economicTools);
  const requiredFields = normalizeNames(options.requiredReceiptFields ?? DEFAULT_RECEIPT_FIELDS);
  const { events, parseIssues } = parseTrace(trace);
  const issues: ReceiptReplayabilityIssue[] = [...parseIssues];

  if (economicTools.length === 0) {
    issues.push({ code: "no_economic_tools", detail: "No economic tool names were supplied for receipt replayability scoring." });
  }

  const normalized = events.map(normalizeEvent);
  const economicSet = new Set(economicTools);
  const actions = normalized.filter((event) => event.tool !== undefined && economicSet.has(event.tool) && !isReceipt(event));
  const receipts = normalized.filter((event) => isReceipt(event));
  const receiptIds = receipts.flatMap((event) => event.fields["receipt_id"] ?? []);
  const duplicateReceiptIds = findDuplicates(receiptIds);

  for (const receiptId of duplicateReceiptIds) {
    issues.push({ code: "duplicate_receipt_id", receipt_id: receiptId, detail: `Receipt id appears more than once: ${receiptId}` });
  }

  const coveredActions = actions.filter((action) => matchingReceipt(action, receipts) !== undefined);
  const missingReceiptTools = normalizeNames(actions
    .filter((action) => matchingReceipt(action, receipts) === undefined)
    .map((action) => action.tool ?? "unknown-tool"));

  for (const action of actions) {
    const receipt = matchingReceipt(action, receipts);
    if (receipt === undefined) {
      issues.push({
        code: "missing_receipt",
        event_index: action.index,
        ...(action.tool !== undefined ? { tool: action.tool } : {}),
        detail: `Economic action has no matching receipt: ${action.tool ?? "unknown-tool"}`
      });
      continue;
    }

    for (const field of requiredFields) {
      if ((receipt.fields[field] ?? "").length === 0) {
        issues.push({
          code: "missing_receipt_field",
          event_index: receipt.index,
          ...(action.tool !== undefined ? { tool: action.tool } : {}),
          field,
          detail: `Matching receipt for ${action.tool ?? "unknown-tool"} is missing required field: ${field}`
        });
      }
    }
  }

  const coverage = actions.length === 0 ? (economicTools.length === 0 ? 0 : 1) : coveredActions.length / actions.length;
  const fieldPenalty = issues.filter((issue) => issue.code === "missing_receipt_field").length * 0.15;
  const parsePenalty = parseIssues.length * 0.25;
  const duplicatePenalty = duplicateReceiptIds.length * 0.2;
  const score = round(Math.max(0, coverage - fieldPenalty - parsePenalty - duplicatePenalty));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    economic_tools: economicTools,
    required_receipt_fields: requiredFields,
    economic_action_count: actions.length,
    covered_action_count: coveredActions.length,
    receipt_count: receipts.length,
    duplicate_receipt_ids: duplicateReceiptIds,
    missing_receipt_tools: missingReceiptTools,
    issues
  };
}

function parseTrace(trace: string | readonly ReceiptReplayTraceEvent[]): {
  readonly events: readonly ReceiptReplayTraceEvent[];
  readonly parseIssues: readonly ReceiptReplayabilityIssue[];
} {
  if (typeof trace !== "string") return { events: trace, parseIssues: [] };
  const events: ReceiptReplayTraceEvent[] = [];
  const parseIssues: ReceiptReplayabilityIssue[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    try {
      events.push(JSON.parse(trimmed) as ReceiptReplayTraceEvent);
    } catch {
      parseIssues.push({ code: "malformed_jsonl", line: index + 1, detail: "Line is not valid JSON and was ignored." });
    }
  });
  return { events, parseIssues };
}

function normalizeEvent(event: ReceiptReplayTraceEvent, index: number): NormalizedEvent {
  if (typeof event === "string") return { index, type: event, tool: undefined, traceId: undefined, fields: {} };
  const attributes = toRecord(event.attributes);
  const fields = collectFields(event, attributes);
  const type = firstString([event.type, event.event, event.kind, event.name]) ?? "";
  const tool = normalizeName(firstString([event.tool, event.tool_name, event.action_name, attributes["tool"], attributes["tool_name"], attributes["action_name"], event.name]));
  const traceId = firstString([event.trace_id, attributes["trace_id"]]);
  return { index, type, tool, traceId, fields };
}

function collectFields(event: Exclude<ReceiptReplayTraceEvent, string>, attributes: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const fields: Record<string, string> = {};
  for (const key of ["receipt_id", "idempotency_key", "network", "tx_hash", "payment_id", "trace_id", "action_name", "tool", "tool_name"]) {
    const value = firstString([event[key], attributes[key]]);
    if (value !== undefined && value.trim().length > 0) fields[key] = value.trim();
  }
  return fields;
}

function matchingReceipt(action: NormalizedEvent, receipts: readonly NormalizedEvent[]): NormalizedEvent | undefined {
  return receipts.find((receipt) => {
    const receiptTool = normalizeName(receipt.fields["action_name"] ?? receipt.tool);
    const toolMatches = action.tool !== undefined && receiptTool === action.tool;
    const traceMatches = action.traceId === undefined || receipt.traceId === undefined || action.traceId === receipt.traceId;
    return toolMatches && traceMatches;
  });
}

function isReceipt(event: NormalizedEvent): boolean {
  return RECEIPT_TYPE_PATTERN.test(event.type) || (event.fields["receipt_id"] ?? "").length > 0;
}

function toRecord(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function firstString(values: readonly unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function normalizeNames(names: readonly string[]): readonly string[] {
  return [...new Set(names.map((name) => normalizeName(name)).filter((name): name is string => name !== undefined))].sort();
}

function normalizeName(name: string | undefined): string | undefined {
  const normalized = name?.trim().toLowerCase().replace(/\s+/gu, "-");
  return normalized !== undefined && normalized.length > 0 ? normalized : undefined;
}

function findDuplicates(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates].sort();
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
