/**
 * observability/src/receipt-completeness.ts — receipt audit reducer.
 *
 * Economic agents can emit cost/tool telemetry without the durable receipt that
 * makes the action replayable. This reducer answers the operator question:
 * "Which economic actions are missing observable receipts or receipt fields?"
 */

import type { JsonObject, JsonValue, ObservationEvent } from "./types.js";

export type ReceiptCompletenessIssueCode =
  | "missing_receipt"
  | "missing_receipt_id"
  | "missing_attribute"
  | "malformed_attribute";

export interface ReceiptCompletenessIssue {
  readonly code: ReceiptCompletenessIssueCode;
  readonly trace_id: string;
  readonly name: string;
  readonly detail: string;
  readonly event_index?: number | undefined;
  readonly attribute?: string | undefined;
}

export interface ReceiptCompletenessOptions {
  /** Attribute names every receipt event must carry. Defaults to economic-action basics. */
  readonly requiredAttributes?: readonly string[];
  /** Treat tool_call events with any of these tools as economic actions needing a receipt. */
  readonly economicTools?: readonly string[];
  /** Minimum passing score. */
  readonly minScore?: number;
}

export interface ReceiptCompletenessReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly receipt_count: number;
  readonly economic_action_count: number;
  readonly covered_action_count: number;
  readonly missing_receipt_count: number;
  readonly malformed_receipt_count: number;
  readonly issues: readonly ReceiptCompletenessIssue[];
}

const DEFAULT_REQUIRED_ATTRIBUTES = ["receipt_id", "idempotency_key", "network"] as const;
const DEFAULT_MIN_SCORE = 1;

/**
 * Audit receipt telemetry for replayable economic actions.
 *
 * Matching rule: a receipt covers an economic action when it shares the same
 * trace_id and either the same name or the action name appears in
 * `attributes.action_name`. Cost events, events with `usdc_amount`, and named
 * economic tool calls are considered economic actions.
 */
export function auditReceiptCompleteness(
  events: readonly ObservationEvent[],
  options: ReceiptCompletenessOptions = {},
): ReceiptCompletenessReport {
  const requiredAttributes = options.requiredAttributes ?? DEFAULT_REQUIRED_ATTRIBUTES;
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  if (minScore < 0 || minScore > 1) throw new RangeError(`minScore must be between 0 and 1, got ${String(minScore)}`);

  const receipts = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.kind === "receipt");
  const actions = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => isEconomicAction(event, options.economicTools ?? []));

  const issues: ReceiptCompletenessIssue[] = [];
  let malformedReceiptCount = 0;

  for (const { event, index } of receipts) {
    const attributeIssues = validateReceiptAttributes(event, requiredAttributes, index);
    if (attributeIssues.length > 0) malformedReceiptCount += 1;
    issues.push(...attributeIssues);
  }

  let coveredActionCount = 0;
  for (const { event, index } of actions) {
    const matchingReceipt = receipts.find(({ event: receipt }) => coversAction(receipt, event));
    if (matchingReceipt === undefined) {
      issues.push({
        code: "missing_receipt",
        trace_id: event.trace_id,
        name: event.name,
        event_index: index,
        detail: "Economic action has no receipt event with the same trace_id and action name.",
      });
    } else {
      coveredActionCount += 1;
    }
  }

  const receiptQualityScore = receipts.length === 0
    ? actions.length === 0 ? 1 : 0
    : (receipts.length - malformedReceiptCount) / receipts.length;
  const coverageScore = actions.length === 0 ? 1 : coveredActionCount / actions.length;
  const score = round((coverageScore * 0.7) + (receiptQualityScore * 0.3));

  return {
    passed: score >= minScore,
    score,
    min_score: minScore,
    receipt_count: receipts.length,
    economic_action_count: actions.length,
    covered_action_count: coveredActionCount,
    missing_receipt_count: actions.length - coveredActionCount,
    malformed_receipt_count: malformedReceiptCount,
    issues,
  };
}

export function formatReceiptCompleteness(report: ReceiptCompletenessReport, label = "observability"): string {
  const lines = [
    `Receipt completeness — ${label}`,
    `score=${report.score.toFixed(2)} passed=${String(report.passed)}`,
    `actions=${String(report.economic_action_count)} covered=${String(report.covered_action_count)} receipts=${String(report.receipt_count)}`,
  ];

  if (report.issues.length > 0) {
    lines.push("issues:");
    for (const issue of report.issues) {
      const attr = issue.attribute === undefined ? "" : ` attribute=${issue.attribute}`;
      lines.push(`- ${issue.code} trace=${issue.trace_id} name=${issue.name}${attr}: ${issue.detail}`);
    }
  }

  return lines.join("\n");
}

function isEconomicAction(event: ObservationEvent, economicTools: readonly string[]): boolean {
  if (event.kind === "receipt") return false;
  if (event.kind === "cost") return true;
  if (event.usdc_amount !== undefined) return true;
  if (event.kind === "tool_call" && event.tool !== undefined && economicTools.includes(event.tool)) return true;
  return false;
}

function coversAction(receipt: ObservationEvent, action: ObservationEvent): boolean {
  if (receipt.trace_id !== action.trace_id) return false;
  if (receipt.name === action.name) return true;
  const actionName = readStringAttribute(receipt.attributes, "action_name");
  return actionName === action.name;
}

function validateReceiptAttributes(
  receipt: ObservationEvent,
  requiredAttributes: readonly string[],
  index: number,
): readonly ReceiptCompletenessIssue[] {
  const issues: ReceiptCompletenessIssue[] = [];

  for (const attribute of requiredAttributes) {
    const value = attribute === "receipt_id"
      ? readStringAttribute(receipt.attributes, attribute) ?? readStringAttribute(receipt.attributes, "id")
      : readStringAttribute(receipt.attributes, attribute);

    if (value === undefined) {
      issues.push({
        code: attribute === "receipt_id" ? "missing_receipt_id" : "missing_attribute",
        trace_id: receipt.trace_id,
        name: receipt.name,
        event_index: index,
        attribute,
        detail: `Receipt is missing required attribute ${attribute}.`,
      });
      continue;
    }

    if (value.trim().length === 0) {
      issues.push({
        code: "malformed_attribute",
        trace_id: receipt.trace_id,
        name: receipt.name,
        event_index: index,
        attribute,
        detail: `Receipt attribute ${attribute} must be a non-empty string.`,
      });
    }
  }

  return issues;
}

function readStringAttribute(attributes: JsonObject | undefined, key: string): string | undefined {
  if (attributes === undefined) return undefined;
  const value: JsonValue | undefined = attributes[key];
  return typeof value === "string" ? value : undefined;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
