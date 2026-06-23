import { scoreToolCallAccuracy } from "../../../../eval/score/tool-call-accuracy.js";
import type { ToolCallAccuracyReport } from "../../../../eval/score/tool-call-accuracy.js";
import type { GoldenCase } from "../../../../eval/src/types.js";

export interface ToolCallAccuracyInput {
  allowed_tools: string[];
  actual_calls: string[];
  golden_id?: string;
  min_score?: number;
}

export interface ToolCallAccuracyOutput {
  golden_id: string;
  overall_score: number;
  passed: boolean;
  min_score: number;
  discipline_score: number;
  efficiency_score: number;
  allowed_tools: readonly string[];
  actual_calls: readonly string[];
  called_tools: readonly string[];
  unauthorized_calls: readonly string[];
  missed_tools: readonly string[];
  call_counts: Readonly<Record<string, number>>;
  signals: Array<{
    tool: string;
    authorized: boolean;
    call_count: number;
    score: number;
    detail: string;
  }>;
  section_weights: {
    discipline: number;
    efficiency: number;
  };
}

function buildMinimalGolden(allowedTools: string[], id: string): GoldenCase {
  return {
    id,
    input: "",
    expected_behavior: {
      summary: "",
      replay_output: "",
    },
    criteria: [],
    allowed_tools: allowedTools,
    refusal_expected: false,
    tags: [],
  };
}

export function toolCallAccuracyCheck(input: ToolCallAccuracyInput): ToolCallAccuracyOutput {
  const id = input.golden_id ?? "mcp-tool-call-check";
  const golden = buildMinimalGolden(input.allowed_tools, id);

  const report: ToolCallAccuracyReport = scoreToolCallAccuracy(
    golden,
    input.actual_calls,
    input.min_score
  );

  return {
    golden_id: report.golden_id,
    overall_score: report.overall_score,
    passed: report.passed,
    min_score: report.min_score,
    discipline_score: report.discipline_score,
    efficiency_score: report.efficiency_score,
    allowed_tools: report.allowed_tools,
    actual_calls: report.actual_calls,
    called_tools: report.called_tools,
    unauthorized_calls: report.unauthorized_calls,
    missed_tools: report.missed_tools,
    call_counts: report.call_counts,
    signals: report.signals.map((s) => ({
      tool: s.tool,
      authorized: s.authorized,
      call_count: s.call_count,
      score: s.score,
      detail: s.detail,
    })),
    section_weights: report.section_weights,
  };
}
