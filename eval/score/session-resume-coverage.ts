export type SessionResumeCoverageIssueCode =
  | "missing_receipt"
  | "invalid_field"
  | "rendered_over_budget"
  | "missing_lineage_session"
  | "missing_content_evidence"
  | "unreported_skip";

export interface SessionResumeCoverageIssue {
  readonly code: SessionResumeCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface SessionResumeCoverageOptions {
  readonly requiredSessionIds?: readonly string[];
  readonly requireContentEvidence?: boolean;
  readonly minScore?: number;
}

export interface SessionResumeCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly issues: readonly SessionResumeCoverageIssue[];
  readonly lineageSessionIds: readonly string[];
  readonly includedTurnCount: number;
  readonly includedStateCount: number;
  readonly skippedItemCount: number;
}

/**
 * Validate the replay artifact emitted before handing resumed context to a model.
 * This is intentionally receipt-only: it never reconstructs or mutates a session.
 */
export function scoreSessionResumeCoverage(
  artifact: unknown,
  options: SessionResumeCoverageOptions = {},
): SessionResumeCoverageReport {
  const minScore = options.minScore ?? 1;
  const issues: SessionResumeCoverageIssue[] = [];
  const record = asRecord(artifact);
  if (!record) return failed(minScore, [{ code: "missing_receipt", path: "$", message: "session resume artifact must be an object" }]);

  const lineage = stringArray(record.lineage_session_ids, "lineage_session_ids", issues);
  const includedTurns = arrayValue(record.included_turns, "included_turns", issues);
  const includedStates = arrayValue(record.included_states, "included_states", issues);
  const skippedItems = arrayValue(record.skipped_items, "skipped_items", issues);
  const maxChars = record.max_chars;
  const renderedChars = record.rendered_char_count;

  if (typeof maxChars !== "number" || !Number.isInteger(maxChars) || maxChars <= 0) {
    issues.push({ code: "invalid_field", path: "max_chars", message: "max_chars must be a positive integer" });
  }
  if (typeof renderedChars !== "number" || !Number.isInteger(renderedChars) || renderedChars < 0) {
    issues.push({ code: "invalid_field", path: "rendered_char_count", message: "rendered_char_count must be a non-negative integer" });
  } else if (typeof maxChars === "number" && renderedChars > maxChars) {
    issues.push({ code: "rendered_over_budget", path: "rendered_char_count", message: "rendered context exceeds max_chars" });
  }

  if (record.ok !== true) issues.push({ code: "invalid_field", path: "ok", message: "resume receipt must be ok" });
  const requiredIds = normalize(options.requiredSessionIds ?? []);
  for (const id of requiredIds) {
    if (!lineage.includes(id)) issues.push({ code: "missing_lineage_session", path: "lineage_session_ids", message: `missing lineage session: ${id}` });
  }
  if (Array.isArray(record.issues) && record.issues.some(issue => {
    const item = asRecord(issue);
    return item?.code === "session_over_budget" || item?.code === "state_over_budget" || item?.code === "turn_over_budget" || item?.code === "budget_exhausted";
  })) {
    issues.push({ code: "rendered_over_budget", path: "issues", message: "resume context reported budget pressure" });
  }
  if ((options.requireContentEvidence ?? true) && includedTurns.length === 0 && includedStates.length === 0) {
    issues.push({ code: "missing_content_evidence", path: "$", message: "resume receipt contains no included turns or state" });
  }
  if (skippedItems.length > 0 && !Array.isArray(record.issues)) {
    issues.push({ code: "unreported_skip", path: "issues", message: "skipped items require an issues array" });
  }

  const denominator = 4 + requiredIds.length;
  const score = Math.max(0, (denominator - issues.length) / denominator);
  return {
    passed: issues.length === 0 && score >= minScore,
    score,
    min_score: minScore,
    issues,
    lineageSessionIds: lineage,
    includedTurnCount: includedTurns.length,
    includedStateCount: includedStates.length,
    skippedItemCount: skippedItems.length,
  };
}

function failed(minScore: number, issues: readonly SessionResumeCoverageIssue[]): SessionResumeCoverageReport {
  return { passed: false, score: 0, min_score: minScore, issues, lineageSessionIds: [], includedTurnCount: 0, includedStateCount: 0, skippedItemCount: 0 };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function arrayValue(value: unknown, path: string, issues: SessionResumeCoverageIssue[]): unknown[] {
  if (!Array.isArray(value)) {
    issues.push({ code: "invalid_field", path, message: `${path} must be an array` });
    return [];
  }
  return value;
}

function stringArray(value: unknown, path: string, issues: SessionResumeCoverageIssue[]): string[] {
  const values = arrayValue(value, path, issues);
  const result: string[] = [];
  values.forEach((item, index) => {
    if (typeof item !== "string" || item.trim().length === 0) {
      issues.push({ code: "invalid_field", path: `${path}[${String(index)}]`, message: "lineage ids must be non-empty strings" });
    } else result.push(item);
  });
  return result;
}

function normalize(values: readonly string[]): string[] {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean))).sort();
}
