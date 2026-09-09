import type { RecallResult, RecallScoreComponents, RecallScoreWeights } from "./recall.js";

export type RecallDiagnosticIssueCode =
  | "no_results"
  | "near_tie"
  | "weak_semantic_match"
  | "recency_dominates"
  | "importance_dominates";

export interface RecallDiagnosticIssue {
  readonly code: RecallDiagnosticIssueCode;
  readonly severity: "info" | "warn";
  readonly detail: string;
  readonly result_id?: string;
}

export interface RecallContributionBreakdown {
  readonly semantic: number;
  readonly recency: number;
  readonly importance: number;
}

export interface RecallResultDiagnostic {
  readonly id: string;
  readonly namespace: string;
  readonly score: number;
  readonly rank: number;
  readonly dominant_component: keyof RecallScoreComponents;
  readonly contributions: RecallContributionBreakdown;
  readonly components: RecallScoreComponents;
  readonly weights: RecallScoreWeights;
}

export interface RecallDiagnosticsOptions {
  /** Echoed into the report to make the diagnostic artifact replayable. */
  readonly query?: string;
  /** Score gap below which the top two memories are treated as ambiguous. Default: 0.05. */
  readonly nearTieThreshold?: number;
  /** Warn when the winning memory's semantic component is below this value. Default: 0.2. */
  readonly minTopSemantic?: number;
}

export interface RecallDiagnosticsReport {
  readonly report_type: "recall_diagnostics";
  readonly query?: string;
  readonly result_count: number;
  readonly top_result_id?: string;
  readonly top_score_gap?: number;
  readonly passed: boolean;
  readonly diagnostics: readonly RecallResultDiagnostic[];
  readonly issues: readonly RecallDiagnosticIssue[];
  readonly recommendations: readonly string[];
}

const DEFAULT_NEAR_TIE_THRESHOLD = 0.05;
const DEFAULT_MIN_TOP_SEMANTIC = 0.2;

export function diagnoseRecallResults(
  results: readonly RecallResult[],
  options: RecallDiagnosticsOptions = {}
): RecallDiagnosticsReport {
  const nearTieThreshold = options.nearTieThreshold ?? DEFAULT_NEAR_TIE_THRESHOLD;
  const minTopSemantic = options.minTopSemantic ?? DEFAULT_MIN_TOP_SEMANTIC;
  const sorted = [...results].sort((a, b) => b.score - a.score);
  const diagnostics = sorted.map((result, index) => diagnoseResult(result, index + 1));
  const issues: RecallDiagnosticIssue[] = [];

  if (sorted.length === 0) {
    issues.push({ code: "no_results", severity: "warn", detail: "Recall query returned no candidate memories." });
  }

  const top = diagnostics[0];
  const second = diagnostics[1];
  const topScoreGap = top !== undefined && second !== undefined ? round(top.score - second.score) : undefined;

  if (top !== undefined && second !== undefined && topScoreGap !== undefined && topScoreGap < nearTieThreshold) {
    issues.push({
      code: "near_tie",
      severity: "info",
      result_id: top.id,
      detail: `Top result '${top.id}' is only ${topScoreGap.toFixed(3)} above '${second.id}'.`
    });
  }

  if (top !== undefined && top.components.semantic < minTopSemantic) {
    issues.push({
      code: "weak_semantic_match",
      severity: "warn",
      result_id: top.id,
      detail: `Top result semantic component ${top.components.semantic.toFixed(3)} is below ${minTopSemantic.toFixed(3)}.`
    });
  }

  for (const diagnostic of diagnostics.slice(0, 3)) {
    if (diagnostic.dominant_component === "recency" && diagnostic.components.semantic < minTopSemantic) {
      issues.push({
        code: "recency_dominates",
        severity: "info",
        result_id: diagnostic.id,
        detail: `Result '${diagnostic.id}' ranks mostly because it is recent, not because it matches the query.`
      });
    }
    if (diagnostic.dominant_component === "importance" && diagnostic.components.semantic < minTopSemantic) {
      issues.push({
        code: "importance_dominates",
        severity: "info",
        result_id: diagnostic.id,
        detail: `Result '${diagnostic.id}' ranks mostly because importance is high, not because it matches the query.`
      });
    }
  }

  const recommendations = buildRecommendations(issues);
  return {
    report_type: "recall_diagnostics",
    ...(options.query !== undefined ? { query: options.query } : {}),
    result_count: sorted.length,
    ...(top !== undefined ? { top_result_id: top.id } : {}),
    ...(topScoreGap !== undefined ? { top_score_gap: topScoreGap } : {}),
    passed: !issues.some((issue) => issue.severity === "warn"),
    diagnostics,
    issues,
    recommendations
  };
}

function diagnoseResult(result: RecallResult, rank: number): RecallResultDiagnostic {
  const contributions = {
    semantic: round(result.score_components.semantic * result.score_weights.semantic),
    recency: round(result.score_components.recency * result.score_weights.recency),
    importance: round(result.score_components.importance * result.score_weights.importance)
  };
  return {
    id: result.id,
    namespace: result.namespace,
    score: round(result.score),
    rank,
    dominant_component: dominantComponent(contributions),
    contributions,
    components: {
      semantic: round(result.score_components.semantic),
      recency: round(result.score_components.recency),
      importance: round(result.score_components.importance)
    },
    weights: {
      semantic: round(result.score_weights.semantic),
      recency: round(result.score_weights.recency),
      importance: round(result.score_weights.importance)
    }
  };
}

function dominantComponent(contributions: RecallContributionBreakdown): keyof RecallScoreComponents {
  const entries: Array<readonly [keyof RecallScoreComponents, number]> = [
    ["semantic", contributions.semantic],
    ["recency", contributions.recency],
    ["importance", contributions.importance]
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0]?.[0] ?? "semantic";
}

function buildRecommendations(issues: readonly RecallDiagnosticIssue[]): readonly string[] {
  const codes = new Set(issues.map((issue) => issue.code));
  const recommendations: string[] = [];
  if (codes.has("no_results")) {
    recommendations.push("Write a reflection or recall document before depending on retrieval for this query.");
  }
  if (codes.has("weak_semantic_match")) {
    recommendations.push("Lower recency/importance weights or add a real semantic embedding backend for this namespace.");
  }
  if (codes.has("near_tie")) {
    recommendations.push("Show multiple memories to the agent or ask the caller to disambiguate before acting.");
  }
  if (codes.has("recency_dominates")) {
    recommendations.push("Increase semantic weight or lengthen the half-life when old but relevant memories are being buried.");
  }
  if (codes.has("importance_dominates")) {
    recommendations.push("Audit importance values; high-salience memories should not override unrelated query intent by default.");
  }
  return recommendations;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
