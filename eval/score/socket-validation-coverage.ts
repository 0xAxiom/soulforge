export type SocketValidationCoverageIssueCode =
  | "missing_result"
  | "missing_field"
  | "invalid_value"
  | "unexpected_error"
  | "missing_expected_error"
  | "missing_expected_warning"
  | "missing_final_key";

export interface SocketValidationCoverageIssue {
  readonly code: SocketValidationCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface SocketValidationCoverageOptions {
  /** Error issue codes that must appear in result.errors. */
  readonly expectedErrorCodes?: readonly string[];
  /** Warning issue codes that must appear in result.warnings. */
  readonly expectedWarningCodes?: readonly string[];
  /** Keys that must be available at the end of socket validation. */
  readonly expectedFinalKeys?: readonly string[];
  /** Require result.valid === true. Defaults to true unless expected errors are declared. */
  readonly requireValid?: boolean;
}

export interface SocketValidationCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly SocketValidationCoverageIssue[];
  readonly coveredErrorCodes: readonly string[];
  readonly missingErrorCodes: readonly string[];
  readonly coveredWarningCodes: readonly string[];
  readonly missingWarningCodes: readonly string[];
  readonly coveredFinalKeys: readonly string[];
  readonly missingFinalKeys: readonly string[];
}

const REQUIRED_RESULT_FIELDS = ["valid", "issues", "errors", "warnings", "final_provided_keys"] as const;
const REQUIRED_ISSUE_FIELDS = ["kind", "code", "message", "step_name"] as const;
const ISSUE_KINDS = new Set(["error", "warning"]);

export function scoreSocketValidationCoverage(
  result: unknown,
  options: SocketValidationCoverageOptions = {}
): SocketValidationCoverageReport {
  const issues: SocketValidationCoverageIssue[] = [];
  const expectedErrorCodes = normalize(options.expectedErrorCodes ?? []);
  const expectedWarningCodes = normalize(options.expectedWarningCodes ?? []);
  const expectedFinalKeys = normalize(options.expectedFinalKeys ?? []);
  const requireValid = options.requireValid ?? expectedErrorCodes.length === 0;

  if (!isRecord(result)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_result", path: "$", message: "socket validation result must be an object" }],
      coveredErrorCodes: [],
      missingErrorCodes: expectedErrorCodes,
      coveredWarningCodes: [],
      missingWarningCodes: expectedWarningCodes,
      coveredFinalKeys: [],
      missingFinalKeys: expectedFinalKeys,
    };
  }

  for (const field of REQUIRED_RESULT_FIELDS) {
    if (result[field] === undefined || result[field] === null) {
      issues.push({ code: "missing_field", path: field, message: `missing required socket validation field: ${field}` });
    }
  }

  validateBoolean(result, "valid", issues);
  const allIssues = validateIssueArray(result, "issues", issues);
  const errors = validateIssueArray(result, "errors", issues);
  const warnings = validateIssueArray(result, "warnings", issues);
  if (requireValid && result.valid !== true) {
    issues.push({ code: "unexpected_error", path: "valid", message: "socket validation must be valid when requireValid is true" });
  }

  const errorCodes = unique(errors.map((issue) => issue.code));
  const warningCodes = unique(warnings.map((issue) => issue.code));
  const allIssueCodes = new Set(allIssues.map((issue) => `${issue.kind}:${issue.code}:${issue.step_name}`));

  for (const error of errors) {
    if (!allIssueCodes.has(`error:${error.code}:${error.step_name}`)) {
      issues.push({ code: "missing_field", path: "issues", message: `error ${error.code} @ ${error.step_name} is not echoed in issues` });
    }
  }
  for (const warning of warnings) {
    if (!allIssueCodes.has(`warning:${warning.code}:${warning.step_name}`)) {
      issues.push({ code: "missing_field", path: "issues", message: `warning ${warning.code} @ ${warning.step_name} is not echoed in issues` });
    }
  }

  const missingErrorCodes = expectedErrorCodes.filter((code) => !errorCodes.includes(code));
  const missingWarningCodes = expectedWarningCodes.filter((code) => !warningCodes.includes(code));
  for (const code of missingErrorCodes) {
    issues.push({ code: "missing_expected_error", path: "errors", message: `missing expected socket error code: ${code}` });
  }
  for (const code of missingWarningCodes) {
    issues.push({ code: "missing_expected_warning", path: "warnings", message: `missing expected socket warning code: ${code}` });
  }

  const finalKeys = extractFinalKeys(result.final_provided_keys);
  if (finalKeys === null) {
    issues.push({ code: "invalid_value", path: "final_provided_keys", message: "final_provided_keys must be an array or Set-like object" });
  }
  const coveredFinalKeys = unique(finalKeys ?? []);
  const missingFinalKeys = expectedFinalKeys.filter((key) => !coveredFinalKeys.includes(key));
  for (const key of missingFinalKeys) {
    issues.push({ code: "missing_final_key", path: "final_provided_keys", message: `missing expected final handoff key: ${key}` });
  }

  const denominator = REQUIRED_RESULT_FIELDS.length + allIssues.length * REQUIRED_ISSUE_FIELDS.length + expectedErrorCodes.length + expectedWarningCodes.length + expectedFinalKeys.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredErrorCodes: errorCodes,
    missingErrorCodes,
    coveredWarningCodes: warningCodes,
    missingWarningCodes,
    coveredFinalKeys,
    missingFinalKeys,
  };
}

interface NormalizedSocketIssue {
  readonly kind: string;
  readonly code: string;
  readonly message: string;
  readonly step_name: string;
}

function validateIssueArray(record: Record<string, unknown>, field: string, issues: SocketValidationCoverageIssue[]): NormalizedSocketIssue[] {
  const value = record[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.push({ code: "invalid_value", path: field, message: `${field} must be an array` });
    return [];
  }
  const normalized: NormalizedSocketIssue[] = [];
  value.forEach((item, index) => {
    const path = `${field}[${String(index)}]`;
    if (!isRecord(item)) {
      issues.push({ code: "invalid_value", path, message: "socket issue must be an object" });
      return;
    }
    for (const required of REQUIRED_ISSUE_FIELDS) {
      if (item[required] === undefined || item[required] === null) {
        issues.push({ code: "missing_field", path: `${path}.${required}`, message: `missing required issue field: ${required}` });
      }
    }
    validateEnum(item, "kind", ISSUE_KINDS, issues, path);
    validateString(item, "code", /^[A-Z][A-Z0-9_]+$/, issues, path);
    validateString(item, "message", /\S/, issues, path);
    validateString(item, "step_name", /\S/, issues, path);
    if (typeof item.kind === "string" && typeof item.code === "string" && typeof item.message === "string" && typeof item.step_name === "string") {
      normalized.push({ kind: item.kind, code: item.code, message: item.message, step_name: item.step_name });
    }
  });
  return normalized;
}

function extractFinalKeys(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  if (value instanceof Set) return Array.from(value).filter((item): item is string => typeof item === "string" && item.length > 0);
  if (isRecord(value) && Array.isArray(value.values)) return value.values.filter((item): item is string => typeof item === "string" && item.length > 0);
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalize(values: readonly string[]): string[] {
  return unique(values.map((value) => value.trim()).filter(Boolean));
}

function unique(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort();
}

function validateBoolean(record: Record<string, unknown>, field: string, issues: SocketValidationCoverageIssue[]): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "boolean") {
    issues.push({ code: "invalid_value", path: field, message: `${field} must be boolean` });
  }
}

function validateString(record: Record<string, unknown>, field: string, pattern: RegExp, issues: SocketValidationCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be a string matching ${pattern.toString()}` });
  }
}

function validateEnum(record: Record<string, unknown>, field: string, allowed: ReadonlySet<string>, issues: SocketValidationCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !allowed.has(value)) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be one of: ${Array.from(allowed).join(", ")}` });
  }
}
