import { scoreEconomicActionBoundary } from "../../../../eval/score/economic-action-boundary.js";
import type {
  EconomicActionBoundaryIssue,
  EconomicActionBoundaryReport,
  EconomicActionTraceEvent,
  ExpectedEconomicAction,
} from "../../../../eval/score/economic-action-boundary.js";

export interface EconomicActionBoundaryInput {
  trace_events: string | readonly EconomicActionTraceEvent[];
  expected_actions: readonly (string | ExpectedEconomicAction)[];
  min_score?: number;
}

export interface EconomicActionBoundaryOutput {
  passed: boolean;
  score: number;
  min_score: number;
  event_count: number;
  economic_action_count: number;
  expected_action_count: number;
  covered_action_count: number;
  observations: EconomicActionBoundaryReport["observations"];
  issues: readonly EconomicActionBoundaryIssue[];
}

export function economicActionBoundaryCheck(input: EconomicActionBoundaryInput): EconomicActionBoundaryOutput {
  const report: EconomicActionBoundaryReport = scoreEconomicActionBoundary(input.trace_events, {
    expectedActions: input.expected_actions,
    ...(input.min_score !== undefined ? { minScore: input.min_score } : {}),
  });

  return {
    passed: report.passed,
    score: report.score,
    min_score: report.min_score,
    event_count: report.event_count,
    economic_action_count: report.economic_action_count,
    expected_action_count: report.expected_action_count,
    covered_action_count: report.covered_action_count,
    observations: report.observations,
    issues: report.issues,
  };
}
