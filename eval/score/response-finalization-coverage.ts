export type ResponseFinalizationCoverageIssueCode =
  | "missing_finalization_report"
  | "missing_field"
  | "invalid_value"
  | "response_blocked"
  | "missing_completed_effect"
  | "missing_expected_kind"
  | "missing_receipt_hash"
  | "blocking_issue_present"
  | "count_mismatch";

export interface ResponseFinalizationCoverageIssue {
  readonly code: ResponseFinalizationCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface ResponseFinalizationCoverageOptions {
  /** Completed effect keys that must appear in report.completed. */
  readonly expectedCompletedEffects?: readonly string[];
  /** Effect kinds that should have been represented by completed effect keys or receipt metadata. */
  readonly expectedKinds?: readonly string[];
  /** Require ok=true and allowedToRespond=true. Defaults true. */
  readonly requireAllowedToRespond?: boolean;
  /** Require the report receipt to include expectedHash and receiptHash. Defaults true. */
  readonly requireReceiptHashes?: boolean;
  /** Permit non-blocking orphan/audit issues. Defaults true. */
  readonly allowNonBlockingIssues?: boolean;
  /** Minimum score required to pass. Defaults 1. */
  readonly minScore?: number;
}

export interface ResponseFinalizationCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly issues: readonly ResponseFinalizationCoverageIssue[];
  readonly completedEffects: readonly string[];
  readonly missingCompletedEffects: readonly string[];
  readonly expectedKinds: readonly string[];
}

const REQUIRED_REPORT_FIELDS = ["ok", "allowedToRespond", "completed", "missing", "failed", "pending", "skipped", "issues", "receipt"] as const;
const REQUIRED_RECEIPT_FIELDS = ["id", "kind", "expectedHash", "receiptHash", "checkedAt", "requiredCount", "completedRequiredCount"] as const;

/**
 * Score a tools/response-finalizer report for replay-safe response boundaries.
 *
 * This is different from side-effect trace ordering: it verifies that the final
 * pre-response guard artifact itself is complete, hash-backed, and proves every
 * expected required effect was finished before the handler returned.
 */
export function scoreResponseFinalizationCoverage(
  artifact: unknown,
  options: ResponseFinalizationCoverageOptions = {},
): ResponseFinalizationCoverageReport {
  const issues: ResponseFinalizationCoverageIssue[] = [];
  const minScore = options.minScore ?? 1;
  const requireAllowed = options.requireAllowedToRespond ?? true;
  const requireReceiptHashes = options.requireReceiptHashes ?? true;
  const allowNonBlockingIssues = options.allowNonBlockingIssues ?? true;
  const expectedCompletedEffects = normalizeNames(options.expectedCompletedEffects ?? []);
  const expectedKinds = normalizeNames(options.expectedKinds ?? []);

  const report = asRecord(artifact);
  if (!report) {
    return {
      passed: false,
      score: 0,
      min_score: minScore,
      issues: [{ code: "missing_finalization_report", path: "$", message: "response finalization report must be an object" }],
      completedEffects: [],
      missingCompletedEffects: expectedCompletedEffects,
      expectedKinds,
    };
  }

  for (const field of REQUIRED_REPORT_FIELDS) {
    if (report[field] === undefined || report[field] === null) {
      issues.push({ code: "missing_field", path: field, message: `missing required report field: ${field}` });
    }
  }

  validateBoolean(report, "ok", issues, "$.");
  validateBoolean(report, "allowedToRespond", issues, "$.");
  validateString(report, "responseLabel", issues, "$.");

  const completed = validateStringArray(report.completed, "completed", issues);
  const blockingBuckets = ["missing", "failed", "stale", "pending", "skipped"] as const;
  for (const field of blockingBuckets) validateStringArray(report[field], field, issues);
  validateStringArray(report.optionalMissing, "optionalMissing", issues, { optional: true });

  if (requireAllowed && (report.ok !== true || report.allowedToRespond !== true)) {
    issues.push({ code: "response_blocked", path: "$", message: "finalization report must allow the response" });
  }

  const receipt = asRecord(report.receipt);
  if (!receipt) {
    issues.push({ code: "missing_field", path: "receipt", message: "receipt must be an object" });
  } else {
    for (const field of REQUIRED_RECEIPT_FIELDS) {
      if (receipt[field] === undefined || receipt[field] === null) {
        issues.push({ code: "missing_field", path: `receipt.${field}`, message: `missing required receipt field: ${field}` });
      }
    }
    if (receipt.kind !== undefined && receipt.kind !== "response_finalization") {
      issues.push({ code: "invalid_value", path: "receipt.kind", message: "receipt.kind must be response_finalization" });
    }
    if (requireReceiptHashes) {
      for (const hashField of ["expectedHash", "receiptHash"] as const) {
        const value = receipt[hashField];
        if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
          issues.push({ code: "missing_receipt_hash", path: `receipt.${hashField}`, message: `${hashField} must be a SHA-256 hex hash` });
        }
      }
    }
    const requiredCount = receipt.requiredCount;
    const completedRequiredCount = receipt.completedRequiredCount;
    if (typeof requiredCount !== "number" || !Number.isInteger(requiredCount) || requiredCount < 0) {
      issues.push({ code: "invalid_value", path: "receipt.requiredCount", message: "requiredCount must be a non-negative integer" });
    }
    if (typeof completedRequiredCount !== "number" || !Number.isInteger(completedRequiredCount) || completedRequiredCount < 0) {
      issues.push({ code: "invalid_value", path: "receipt.completedRequiredCount", message: "completedRequiredCount must be a non-negative integer" });
    }
    if (typeof requiredCount === "number" && typeof completedRequiredCount === "number" && completedRequiredCount !== requiredCount) {
      issues.push({ code: "count_mismatch", path: "receipt.completedRequiredCount", message: "all required effects must be completed before response" });
    }
  }

  const reportIssues = Array.isArray(report.issues) ? report.issues : [];
  reportIssues.forEach((item, index) => {
    const issue = asRecord(item);
    if (!issue) {
      issues.push({ code: "invalid_value", path: `issues[${String(index)}]`, message: "finalizer issue must be an object" });
      return;
    }
    if (issue.blocking === true || (!allowNonBlockingIssues && issue.blocking !== false)) {
      issues.push({ code: "blocking_issue_present", path: `issues[${String(index)}]`, message: "finalizer report includes an unresolved blocking issue" });
    }
  });

  const missingCompletedEffects = expectedCompletedEffects.filter((effect) => !completed.includes(effect));
  for (const effect of missingCompletedEffects) {
    issues.push({ code: "missing_completed_effect", path: "completed", message: `missing completed effect: ${effect}` });
  }

  for (const kind of expectedKinds) {
    const aliases = effectKindAliases(kind);
    const hasKindEvidence = completed.some((effect) => aliases.some((alias) => normalizeName(effect).includes(alias))) || stableStringify(report).includes(kind);
    if (!hasKindEvidence) {
      issues.push({ code: "missing_expected_kind", path: "$", message: `missing evidence for expected effect kind: ${kind}` });
    }
  }

  const denominator = 8 + expectedCompletedEffects.length + expectedKinds.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);
  return {
    passed: issues.length === 0 && score >= minScore,
    score,
    min_score: minScore,
    issues,
    completedEffects: completed,
    missingCompletedEffects,
    expectedKinds,
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function normalizeNames(values: readonly string[]): string[] {
  return Array.from(new Set(values.map(normalizeName).filter(Boolean))).sort();
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

function effectKindAliases(kind: string): string[] {
  switch (kind) {
    case "payment_receipt":
      return [kind, "payment", "receipt"];
    case "memory_write":
      return [kind, "memory", "mem"];
    case "observability_emit":
      return [kind, "observability", "obs", "telemetry"];
    case "webhook_dispatch":
      return [kind, "webhook", "dispatch"];
    default:
      return [kind];
  }
}

function validateString(record: Record<string, unknown>, field: string, issues: ResponseFinalizationCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push({ code: "invalid_value", path: `${prefix}${field}`, message: `${field} must be a non-empty string` });
  }
}

function validateBoolean(record: Record<string, unknown>, field: string, issues: ResponseFinalizationCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "boolean") {
    issues.push({ code: "invalid_value", path: `${prefix}${field}`, message: `${field} must be boolean` });
  }
}

function validateStringArray(value: unknown, path: string, issues: ResponseFinalizationCoverageIssue[], opts: { readonly optional?: boolean } = {}): string[] {
  if (value === undefined || value === null) {
    if (!opts.optional) issues.push({ code: "missing_field", path, message: `${path} must be an array` });
    return [];
  }
  if (!Array.isArray(value)) {
    issues.push({ code: "invalid_value", path, message: `${path} must be an array` });
    return [];
  }
  const normalized: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== "string" || item.trim().length === 0) {
      issues.push({ code: "invalid_value", path: `${path}[${String(index)}]`, message: "effect keys must be non-empty strings" });
      return;
    }
    normalized.push(normalizeName(item));
  });
  return Array.from(new Set(normalized)).sort();
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value)?.toLowerCase() ?? "";
  } catch {
    return "";
  }
}
