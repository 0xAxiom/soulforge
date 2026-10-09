export type RecallRankingCoverageIssueCode =
  | "missing_results"
  | "missing_field"
  | "invalid_value"
  | "missing_expected_memory"
  | "below_min_score"
  | "missing_score_component"
  | "missing_score_weight"
  | "weights_not_normalized"
  | "score_mismatch"
  | "missing_provenance";

export interface RecallRankingCoverageIssue {
  readonly code: RecallRankingCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface RecallRankingCoverageOptions {
  /** Memory ids that must appear in the ranked result set. */
  readonly expectedMemoryIds?: readonly string[];
  /** Minimum number of recall results required. Defaults to 1. */
  readonly minResults?: number;
  /** Minimum composite score required for every returned result. Defaults to 0. */
  readonly minScore?: number;
  /** Require provenance object with schema and embedding versions. Defaults to true. */
  readonly requireProvenance?: boolean;
  /** Allowed absolute difference between reported score and weighted components. Defaults to 0.000001. */
  readonly scoreTolerance?: number;
}

export interface RecallRankingCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly RecallRankingCoverageIssue[];
  readonly coveredMemoryIds: readonly string[];
  readonly missingMemoryIds: readonly string[];
}

const REQUIRED_RESULT_FIELDS = ["id", "namespace", "text", "score", "importance", "score_components", "score_weights", "provenance"] as const;
const SCORE_COMPONENT_FIELDS = ["semantic", "recency", "importance"] as const;
const SCORE_WEIGHT_FIELDS = ["semantic", "recency", "importance"] as const;

export function scoreRecallRankingCoverage(
  results: unknown,
  options: RecallRankingCoverageOptions = {}
): RecallRankingCoverageReport {
  const issues: RecallRankingCoverageIssue[] = [];
  const expectedMemoryIds = normalizeIds(options.expectedMemoryIds ?? []);
  const minResults = options.minResults ?? 1;
  const minScore = options.minScore ?? 0;
  const requireProvenance = options.requireProvenance ?? true;
  const scoreTolerance = options.scoreTolerance ?? 0.000001;

  if (!Array.isArray(results)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_results", path: "$", message: "recall ranking results must be an array" }],
      coveredMemoryIds: [],
      missingMemoryIds: expectedMemoryIds,
    };
  }

  if (results.length < minResults) {
    issues.push({ code: "missing_results", path: "$", message: `expected at least ${String(minResults)} recall results, got ${String(results.length)}` });
  }

  const coveredMemoryIds: string[] = [];

  results.forEach((result, index) => {
    const path = `[${String(index)}]`;
    if (!isRecord(result)) {
      issues.push({ code: "invalid_value", path, message: "recall result must be an object" });
      return;
    }

    for (const field of REQUIRED_RESULT_FIELDS) {
      if (result[field] === undefined || result[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing required recall result field: ${field}` });
      }
    }

    validateString(result, "id", /\S/, issues, path);
    validateString(result, "namespace", /\S/, issues, path);
    validateString(result, "text", /\S/, issues, path);
    validateNumber(result, "score", issues, { min: 0, max: 1 }, path);
    validateNumber(result, "importance", issues, { min: 0, max: 1 }, path);

    if (typeof result.id === "string" && result.id.trim().length > 0) coveredMemoryIds.push(result.id.trim());
    if (typeof result.score === "number" && Number.isFinite(result.score) && result.score < minScore) {
      issues.push({ code: "below_min_score", path: `${path}.score`, message: `score ${String(result.score)} is below minScore ${String(minScore)}` });
    }

    const components = isRecord(result.score_components) ? result.score_components : undefined;
    const weights = isRecord(result.score_weights) ? result.score_weights : undefined;

    if (components === undefined) {
      issues.push({ code: "missing_score_component", path: `${path}.score_components`, message: "score_components must expose semantic, recency, and importance" });
    } else {
      for (const field of SCORE_COMPONENT_FIELDS) validateNumber(components, field, issues, { min: 0, max: 1 }, `${path}.score_components`, "missing_score_component");
    }

    if (weights === undefined) {
      issues.push({ code: "missing_score_weight", path: `${path}.score_weights`, message: "score_weights must expose semantic, recency, and importance" });
    } else {
      for (const field of SCORE_WEIGHT_FIELDS) validateNumber(weights, field, issues, { min: 0, max: 1 }, `${path}.score_weights`, "missing_score_weight");
      const totalWeight = SCORE_WEIGHT_FIELDS.reduce((sum, field) => sum + numeric(weights[field]), 0);
      if (Math.abs(totalWeight - 1) > scoreTolerance) {
        issues.push({ code: "weights_not_normalized", path: `${path}.score_weights`, message: `score_weights must sum to 1, got ${String(totalWeight)}` });
      }
    }

    if (components !== undefined && weights !== undefined && typeof result.score === "number") {
      const expectedScore = SCORE_COMPONENT_FIELDS.reduce((sum, field) => sum + numeric(components[field]) * numeric(weights[field]), 0);
      if (Math.abs(result.score - expectedScore) > scoreTolerance) {
        issues.push({ code: "score_mismatch", path: `${path}.score`, message: `score ${String(result.score)} does not match weighted score components ${String(expectedScore)}` });
      }
    }

    if (requireProvenance) {
      if (!isRecord(result.provenance)) {
        issues.push({ code: "missing_provenance", path: `${path}.provenance`, message: "provenance must be an object" });
      } else {
        validateString(result.provenance, "schema_version", /\S/, issues, `${path}.provenance`, "missing_provenance");
        validateString(result.provenance, "embedding_version", /\S/, issues, `${path}.provenance`, "missing_provenance");
        validateString(result.provenance, "created_at", /\S/, issues, `${path}.provenance`, "missing_provenance");
      }
    }
  });

  const uniqueCovered = Array.from(new Set(coveredMemoryIds)).sort();
  const missingMemoryIds = expectedMemoryIds.filter((id) => !uniqueCovered.includes(id));
  for (const id of missingMemoryIds) {
    issues.push({ code: "missing_expected_memory", path: "$", message: `missing expected memory id: ${id}` });
  }

  const denominator = Math.max(minResults, results.length) * (REQUIRED_RESULT_FIELDS.length + SCORE_COMPONENT_FIELDS.length + SCORE_WEIGHT_FIELDS.length) + expectedMemoryIds.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredMemoryIds: uniqueCovered,
    missingMemoryIds,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeIds(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort();
}

function numeric(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function validateString(
  record: Record<string, unknown>,
  field: string,
  pattern: RegExp,
  issues: RecallRankingCoverageIssue[],
  prefix: string,
  missingCode: RecallRankingCoverageIssueCode = "invalid_value"
): void {
  const value = record[field];
  if (value === undefined || value === null) {
    if (missingCode !== "invalid_value") {
      issues.push({ code: missingCode, path: `${prefix}.${field}`, message: `${field} is required` });
    }
    return;
  }
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: missingCode, path: `${prefix}.${field}`, message: `${field} must be a string matching ${pattern.toString()}` });
  }
}

function validateNumber(
  record: Record<string, unknown>,
  field: string,
  issues: RecallRankingCoverageIssue[],
  options: { readonly min?: number; readonly max?: number },
  prefix: string,
  missingCode: RecallRankingCoverageIssueCode = "invalid_value"
): void {
  const value = record[field];
  if (value === undefined || value === null) {
    issues.push({ code: missingCode, path: `${prefix}.${field}`, message: `${field} is required` });
    return;
  }
  const valid = typeof value === "number" && Number.isFinite(value)
    && (options.min === undefined || value >= options.min)
    && (options.max === undefined || value <= options.max);
  if (!valid) {
    const range = `${options.min === undefined ? "" : ` >= ${String(options.min)}`}${options.max === undefined ? "" : ` <= ${String(options.max)}`}`;
    issues.push({ code: missingCode, path: `${prefix}.${field}`, message: `${field} must be a finite number${range}` });
  }
}
