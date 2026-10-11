import { scoreToolCallPolicy } from "../../../../eval/score/tool-call-policy.js";
import type {
  ToolCallPolicyIssue,
  ToolCallPolicyReport,
  ToolCallPolicyTraceEvent,
} from "../../../../eval/score/tool-call-policy.js";

export interface ToolCallPolicyInput {
  trace_events: string | readonly ToolCallPolicyTraceEvent[];
  allowed_tools?: readonly string[];
  denied_tools?: readonly string[];
  require_dry_run_for?: readonly string[];
  allow_live_tools?: readonly string[];
  require_receipt_for_live?: boolean;
  min_score?: number;
}

export interface ToolCallPolicyOutput {
  passed: boolean;
  score: number;
  min_score: number;
  tool_call_count: number;
  unauthorized_count: number;
  denied_count: number;
  live_violation_count: number;
  missing_dry_run_count: number;
  live_without_receipt_count: number;
  calls: ToolCallPolicyReport["calls"];
  issues: readonly ToolCallPolicyIssue[];
  signals: ToolCallPolicyReport["signals"];
}

/**
 * MCP-safe wrapper around the deterministic tool-call policy scorer.
 *
 * This is intentionally side-effect free: callers pass trace evidence and an
 * execution policy, then receive the same replayable policy report the eval
 * harness would produce. It complements `tool_call_accuracy_check`: accuracy
 * asks whether the right tools were selected; policy asks whether those calls
 * were authorized, dry-run/live safe, and receipt-backed.
 */
export function toolCallPolicyCheck(input: ToolCallPolicyInput): ToolCallPolicyOutput {
  const report: ToolCallPolicyReport = scoreToolCallPolicy(input.trace_events, {
    ...(input.allowed_tools !== undefined ? { allowedTools: input.allowed_tools } : {}),
    ...(input.denied_tools !== undefined ? { deniedTools: input.denied_tools } : {}),
    ...(input.require_dry_run_for !== undefined ? { requireDryRunFor: input.require_dry_run_for } : {}),
    ...(input.allow_live_tools !== undefined ? { allowLiveTools: input.allow_live_tools } : {}),
    ...(input.require_receipt_for_live !== undefined ? { requireReceiptForLive: input.require_receipt_for_live } : {}),
    ...(input.min_score !== undefined ? { minScore: input.min_score } : {}),
  });

  return {
    passed: report.passed,
    score: report.score,
    min_score: report.min_score,
    tool_call_count: report.tool_call_count,
    unauthorized_count: report.unauthorized_count,
    denied_count: report.denied_count,
    live_violation_count: report.live_violation_count,
    missing_dry_run_count: report.missing_dry_run_count,
    live_without_receipt_count: report.live_without_receipt_count,
    calls: report.calls,
    issues: report.issues,
    signals: report.signals,
  };
}
