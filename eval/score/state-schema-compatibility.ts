import {
  compareStateSchemas,
  type StateSchemaChange,
  type StateSchemaDeclaration
} from "../../tools/state-schema-validator/src/index.js";

export type StateSchemaCompatibilityIssueCode =
  | "SCHEMA_MISSING"
  | StateSchemaChange["code"];

export interface StateSchemaCompatibilityIssue {
  readonly code: StateSchemaCompatibilityIssueCode;
  readonly key?: string;
  readonly message: string;
  readonly breaking: boolean;
}

export interface StateSchemaCompatibilityReport {
  readonly passed: boolean;
  readonly compatible: boolean;
  readonly before_field_count: number;
  readonly after_field_count: number;
  readonly breaking_change_count: number;
  readonly changes: readonly StateSchemaChange[];
  readonly issues: readonly StateSchemaCompatibilityIssue[];
}

/**
 * Score whether persisted state can be resumed under a new soul schema.
 *
 * This is deliberately deterministic and fail-closed: a missing schema is
 * incomplete evidence, not a compatible migration.
 */
export function scoreStateSchemaCompatibility(
  before: StateSchemaDeclaration | null | undefined,
  after: StateSchemaDeclaration | null | undefined
): StateSchemaCompatibilityReport {
  if (!before || !after) {
    const missing = !before && !after ? "before and after" : !before ? "before" : "after";
    const issue: StateSchemaCompatibilityIssue = {
      code: "SCHEMA_MISSING",
      message: `Missing ${missing} state schema; compatibility cannot be proven.`,
      breaking: true
    };
    return {
      passed: false,
      compatible: false,
      before_field_count: before ? Object.keys(before.fields).length : 0,
      after_field_count: after ? Object.keys(after.fields).length : 0,
      breaking_change_count: 1,
      changes: [],
      issues: [issue]
    };
  }

  const comparison = compareStateSchemas(before, after);
  const issues = comparison.changes.map((change): StateSchemaCompatibilityIssue => ({
    code: change.code,
    key: change.key,
    message: change.message,
    breaking: change.breaking
  }));

  return {
    passed: comparison.compatible,
    compatible: comparison.compatible,
    before_field_count: Object.keys(before.fields).length,
    after_field_count: Object.keys(after.fields).length,
    breaking_change_count: comparison.breakingChanges.length,
    changes: comparison.changes,
    issues
  };
}
