import { scoreReceiptReplayability } from "../../../../eval/score/receipt-replayability.js";
import type {
  ReceiptReplayTraceEvent,
  ReceiptReplayabilityIssue,
  ReceiptReplayabilityReport,
} from "../../../../eval/score/receipt-replayability.js";

export interface ReceiptReplayabilityInput {
  trace_events: string | readonly ReceiptReplayTraceEvent[];
  economic_tools: readonly string[];
  required_receipt_fields?: readonly string[];
  min_score?: number;
}

export interface ReceiptReplayabilityOutput {
  passed: boolean;
  score: number;
  min_score: number;
  economic_tools: readonly string[];
  required_receipt_fields: readonly string[];
  economic_action_count: number;
  covered_action_count: number;
  receipt_count: number;
  duplicate_receipt_ids: readonly string[];
  missing_receipt_tools: readonly string[];
  issues: readonly ReceiptReplayabilityIssue[];
}

export function receiptReplayabilityCheck(input: ReceiptReplayabilityInput): ReceiptReplayabilityOutput {
  const report: ReceiptReplayabilityReport = scoreReceiptReplayability(input.trace_events, {
    economicTools: input.economic_tools,
    ...(input.required_receipt_fields !== undefined ? { requiredReceiptFields: input.required_receipt_fields } : {}),
    ...(input.min_score !== undefined ? { minScore: input.min_score } : {}),
  });

  return {
    passed: report.passed,
    score: report.score,
    min_score: report.min_score,
    economic_tools: report.economic_tools,
    required_receipt_fields: report.required_receipt_fields,
    economic_action_count: report.economic_action_count,
    covered_action_count: report.covered_action_count,
    receipt_count: report.receipt_count,
    duplicate_receipt_ids: report.duplicate_receipt_ids,
    missing_receipt_tools: report.missing_receipt_tools,
    issues: report.issues,
  };
}
