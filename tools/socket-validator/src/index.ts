/**
 * tools/socket-validator — Build-time socket compatibility validation.
 *
 * Implements the Haystack "socket validation" insight from
 * research/2026-05-28-haystack.md: most type mismatches between pipeline
 * steps are detectable at assembly time, before the workflow runs.
 *
 * WorkflowStepDefinition steps can declare:
 *   input_schema  — JSON Schema describing keys this step reads from the handoff
 *   output_schema — JSON Schema describing keys this step writes to the handoff
 *
 * The validator tracks which keys are "available" in the accumulated handoff and
 * checks, for each step, that every key listed as required in its input_schema
 * was declared as an output by some earlier step (or by the caller-supplied
 * initial_keys set). Missing required inputs surface as errors; optional inputs
 * that are absent surface as warnings. When both producer and consumer declare
 * simple JSON Schema types, incompatible sockets surface at assembly time too.
 * Shadow writes (a step declaring an output key that already exists in the
 * handoff) surface as warnings.
 *
 * This extends, but does not replace, WorkflowValidator (structural checks like
 * unique step names, safe pipelineId, etc.). Run both: WorkflowValidator first,
 * then validateSockets on the same step list.
 */

import type { WorkflowStepDefinition } from "../../workflow-runner/src/index.js";

// ---------------------------------------------------------------------------
// Schema types
// ---------------------------------------------------------------------------

/**
 * A minimal JSON Schema shape. Only the fields this validator inspects are
 * declared; all others are allowed through (the validator never rejects
 * unknown schema fields).
 */
export interface StepSchema {
  /** Property declarations. Keys map to minimal schema objects. */
  readonly properties?: Readonly<Record<string, StepPropertySchema>>;
  /**
   * Keys that MUST be present in the handoff before this step runs.
   * Must be a subset of the properties keys when properties is declared.
   */
  readonly required?: readonly string[];
}

export type StepSchemaScalar = string | number | boolean | null;

export interface StepPropertySchema {
  readonly type?: string;
  readonly description?: string;
  readonly items?: { readonly type?: string };
  /** Optional literal value constraint for build-time socket compatibility. */
  readonly const?: StepSchemaScalar;
  /** Optional finite value set constraint for build-time socket compatibility. */
  readonly enum?: readonly StepSchemaScalar[];
}

// ---------------------------------------------------------------------------
// TypedStepDefinition
// ---------------------------------------------------------------------------

/**
 * A WorkflowStepDefinition augmented with optional typed socket declarations.
 *
 * Both schemas are optional. Steps without schemas are skipped by the
 * validator (no issues generated, no keys added to the provided set unless
 * output_schema is declared).
 */
export interface TypedStepDefinition extends WorkflowStepDefinition {
  /**
   * Keys this step reads from the accumulated handoff.
   * - required[] → keys that MUST be available → missing → error
   * - properties (non-required) → keys that SHOULD be available → missing → warning
   */
  readonly input_schema?: StepSchema;

  /**
   * Keys this step adds or overwrites in the accumulated handoff.
   * - properties keys → available to all downstream steps
   * - Overwriting an existing key → warning (shadow write)
   */
  readonly output_schema?: StepSchema;
}

// ---------------------------------------------------------------------------
// Issue / result types
// ---------------------------------------------------------------------------

export type SocketIssueCode =
  | "MISSING_INPUT_KEY"
  | "OPTIONAL_INPUT_KEY_MISSING"
  | "REQUIRED_INPUT_TYPE_MISMATCH"
  | "OPTIONAL_INPUT_TYPE_MISMATCH"
  | "OUTPUT_SHADOWS_EXISTING_KEY"
  | "DUPLICATE_REQUIRED_KEY"
  | "REQUIRED_KEY_NOT_DECLARED"
  | "UNSUPPORTED_SCHEMA_TYPE"
  | "UNSUPPORTED_ARRAY_ITEM_TYPE"
  | "DUPLICATE_ENUM_VALUE"
  | "ENUM_VALUE_TYPE_MISMATCH"
  | "CONST_TYPE_MISMATCH";

export interface SocketIssue {
  readonly kind: "error" | "warning";
  readonly code: SocketIssueCode;
  readonly message: string;
  readonly step_name: string;
  /** The key that triggered the issue, when applicable. */
  readonly key?: string;
  /** Type expected by the consuming step, when a type mismatch is detected. */
  readonly expected_type?: string;
  /** Type produced by the upstream step, when a type mismatch is detected. */
  readonly actual_type?: string;
}

export interface SocketValidationResult {
  readonly valid: boolean;
  readonly issues: readonly SocketIssue[];
  readonly errors: readonly SocketIssue[];
  readonly warnings: readonly SocketIssue[];
  /** Keys available at the end of the pipeline (for chaining validations). */
  readonly final_provided_keys: ReadonlySet<string>;
  /** Declared output schemas available at the end of the pipeline. */
  readonly final_provided_schemas: ReadonlyMap<string, StepPropertySchema>;
}

// ---------------------------------------------------------------------------
// Core validation function
// ---------------------------------------------------------------------------

/**
 * Validates build-time socket compatibility across an ordered list of
 * TypedStepDefinitions.
 *
 * The validator simulates the handoff as it would be accumulated at runtime:
 * starting from initial_keys, it processes each step in order, checking
 * input_schema constraints against the current provided set, then adding
 * output_schema keys to the set for downstream steps.
 *
 * @param steps       - Ordered step list. Steps without schemas generate no issues.
 * @param initial_keys - Keys in the initial handoff before any step runs.
 *                      Common use: pass the keys the caller supplies to run().
 */
export function validateSockets(
  steps: readonly TypedStepDefinition[],
  initial_keys: readonly string[] = []
): SocketValidationResult {
  const issues: SocketIssue[] = [];
  const provided = new Set<string>(initial_keys);
  const providedSchemas = new Map<string, StepPropertySchema>();

  for (const step of steps) {
    const name = step.name;

    issues.push(...validateSchemaDeclaration(name, "input_schema", step.input_schema));
    issues.push(...validateSchemaDeclaration(name, "output_schema", step.output_schema));

    // --- input_schema: required keys ---
    const requiredKeys = new Set<string>(step.input_schema?.required ?? []);
    for (const key of requiredKeys) {
      if (!provided.has(key)) {
        issues.push({
          kind: "error",
          code: "MISSING_INPUT_KEY",
          message:
            `Step "${name}" requires input key "${key}" but no prior step ` +
            `declares it as an output, and it is not in initial_keys.`,
          step_name: name,
          key
        });
      } else {
        const expected = step.input_schema?.properties?.[key];
        const actual = providedSchemas.get(key);
        const mismatch = typeMismatch(expected, actual);
        if (mismatch) {
          issues.push({
            kind: "error",
            code: "REQUIRED_INPUT_TYPE_MISMATCH",
            message:
              `Step "${name}" requires input key "${key}" as ${mismatch.expected} ` +
              `but the upstream output declares ${mismatch.actual}.`,
            step_name: name,
            key,
            expected_type: mismatch.expected,
            actual_type: mismatch.actual
          });
        }
      }
    }

    // --- input_schema: optional properties ---
    if (step.input_schema?.properties) {
      for (const key of Object.keys(step.input_schema.properties)) {
        if (requiredKeys.has(key)) continue; // already checked above
        if (!provided.has(key)) {
          issues.push({
            kind: "warning",
            code: "OPTIONAL_INPUT_KEY_MISSING",
            message:
              `Step "${name}" references optional input key "${key}" which is not ` +
              `declared by any prior step's output_schema. It will be undefined ` +
              `at runtime unless the caller supplies it externally.`,
            step_name: name,
            key
          });
        } else {
          const expected = step.input_schema.properties[key];
          const actual = providedSchemas.get(key);
          const mismatch = typeMismatch(expected, actual);
          if (mismatch) {
            issues.push({
              kind: "warning",
              code: "OPTIONAL_INPUT_TYPE_MISMATCH",
              message:
                `Step "${name}" references optional input key "${key}" as ${mismatch.expected} ` +
                `but the upstream output declares ${mismatch.actual}.`,
              step_name: name,
              key,
              expected_type: mismatch.expected,
              actual_type: mismatch.actual
            });
          }
        }
      }
    }

    // --- output_schema: register keys, warn on shadow writes ---
    if (step.output_schema?.properties) {
      for (const key of Object.keys(step.output_schema.properties)) {
        if (provided.has(key)) {
          issues.push({
            kind: "warning",
            code: "OUTPUT_SHADOWS_EXISTING_KEY",
            message:
              `Step "${name}" declares output key "${key}" which already exists ` +
              `in the accumulated handoff. The new value will overwrite the prior one.`,
            step_name: name,
            key
          });
        }
        provided.add(key);
        providedSchemas.set(key, step.output_schema.properties[key] ?? {});
      }
    }
  }

  const errors = issues.filter((i) => i.kind === "error");
  const warnings = issues.filter((i) => i.kind === "warning");
  return {
    valid: errors.length === 0,
    issues,
    errors,
    warnings,
    final_provided_keys: new Set(provided),
    final_provided_schemas: new Map(providedSchemas)
  };
}

function typeMismatch(
  expected: StepPropertySchema | undefined,
  actual: StepPropertySchema | undefined
): { expected: string; actual: string } | null {
  if (!expected || !actual) return null;
  if (!expected.type || !actual.type) return null;
  if (expected.type !== actual.type) {
    return { expected: describeType(expected), actual: describeType(actual) };
  }
  if (expected.type === "array" && actual.type === "array" && expected.items?.type && actual.items?.type && expected.items.type !== actual.items.type) {
    return { expected: describeType(expected), actual: describeType(actual) };
  }
  const literalMismatch = literalConstraintMismatch(expected, actual);
  if (literalMismatch) return literalMismatch;
  return null;
}

function literalConstraintMismatch(
  expected: StepPropertySchema,
  actual: StepPropertySchema
): { expected: string; actual: string } | null {
  const expectedValues = allowedLiteralValues(expected);
  if (expectedValues === undefined) return null;

  const actualValues = allowedLiteralValues(actual);
  if (actualValues === undefined) {
    return { expected: describeType(expected), actual: describeType(actual) };
  }

  const expectedKeys = new Set(expectedValues.map(literalKey));
  const incompatible = actualValues.filter((value) => !expectedKeys.has(literalKey(value)));
  if (incompatible.length > 0) {
    return { expected: describeType(expected), actual: describeType(actual) };
  }
  return null;
}

function allowedLiteralValues(schema: StepPropertySchema): readonly StepSchemaScalar[] | undefined {
  if (Object.prototype.hasOwnProperty.call(schema, "const")) {
    return [schema.const ?? null];
  }
  if (schema.enum !== undefined) return schema.enum;
  return undefined;
}

function literalKey(value: StepSchemaScalar): string {
  return `${typeof value}:${String(value)}`;
}

const SUPPORTED_SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "object", "array", "null"]);

function validateSchemaDeclaration(
  stepName: string,
  schemaName: "input_schema" | "output_schema",
  schema: StepSchema | undefined
): SocketIssue[] {
  if (!schema) return [];

  const issues: SocketIssue[] = [];
  const seenRequired = new Set<string>();
  const properties = schema.properties;

  for (const key of schema.required ?? []) {
    if (seenRequired.has(key)) {
      issues.push({
        kind: "error",
        code: "DUPLICATE_REQUIRED_KEY",
        message: `Step "${stepName}" ${schemaName} declares required key "${key}" more than once.`,
        step_name: stepName,
        key
      });
      continue;
    }
    seenRequired.add(key);

    if (properties && !(key in properties)) {
      issues.push({
        kind: "error",
        code: "REQUIRED_KEY_NOT_DECLARED",
        message:
          `Step "${stepName}" ${schemaName} marks key "${key}" as required ` +
          `but does not declare it in properties.`,
        step_name: stepName,
        key
      });
    }
  }

  if (!properties) return issues;

  for (const [key, property] of Object.entries(properties)) {
    if (!property.type) continue;
    if (!SUPPORTED_SCHEMA_TYPES.has(property.type)) {
      issues.push({
        kind: "error",
        code: "UNSUPPORTED_SCHEMA_TYPE",
        message:
          `Step "${stepName}" ${schemaName} key "${key}" declares unsupported ` +
          `type "${property.type}". Supported types: ${[...SUPPORTED_SCHEMA_TYPES].join(", ")}.`,
        step_name: stepName,
        key,
        expected_type: [...SUPPORTED_SCHEMA_TYPES].join(" | "),
        actual_type: property.type
      });
    }

    const itemType = property.items?.type;
    if (property.type === "array" && itemType && !SUPPORTED_SCHEMA_TYPES.has(itemType)) {
      issues.push({
        kind: "error",
        code: "UNSUPPORTED_ARRAY_ITEM_TYPE",
        message:
          `Step "${stepName}" ${schemaName} key "${key}" declares unsupported ` +
          `array item type "${itemType}".`,
        step_name: stepName,
        key,
        expected_type: [...SUPPORTED_SCHEMA_TYPES].join(" | "),
        actual_type: `array<${itemType}>`
      });
    }

    issues.push(...validateLiteralConstraints(stepName, schemaName, key, property));
  }

  return issues;
}

function validateLiteralConstraints(
  stepName: string,
  schemaName: "input_schema" | "output_schema",
  key: string,
  property: StepPropertySchema
): SocketIssue[] {
  const issues: SocketIssue[] = [];
  const seenEnumValues = new Set<string>();

  for (const value of property.enum ?? []) {
    const valueKey = literalKey(value);
    if (seenEnumValues.has(valueKey)) {
      issues.push({
        kind: "error",
        code: "DUPLICATE_ENUM_VALUE",
        message: `Step "${stepName}" ${schemaName} key "${key}" repeats enum value ${JSON.stringify(value)}.`,
        step_name: stepName,
        key,
        actual_type: describeLiteralValue(value)
      });
    }
    seenEnumValues.add(valueKey);
    if (!literalMatchesDeclaredType(value, property.type)) {
      issues.push({
        kind: "error",
        code: "ENUM_VALUE_TYPE_MISMATCH",
        message:
          `Step "${stepName}" ${schemaName} key "${key}" declares enum value ` +
          `${JSON.stringify(value)} outside declared type ${describeType(property)}.`,
        step_name: stepName,
        key,
        expected_type: describeType(property),
        actual_type: describeLiteralValue(value)
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(property, "const") && !literalMatchesDeclaredType(property.const ?? null, property.type)) {
    issues.push({
      kind: "error",
      code: "CONST_TYPE_MISMATCH",
      message:
        `Step "${stepName}" ${schemaName} key "${key}" declares const value ` +
        `${JSON.stringify(property.const ?? null)} outside declared type ${describeType(property)}.`,
      step_name: stepName,
      key,
      expected_type: describeType(property),
      actual_type: describeLiteralValue(property.const ?? null)
    });
  }

  return issues;
}

function literalMatchesDeclaredType(value: StepSchemaScalar, declaredType: string | undefined): boolean {
  if (declaredType === undefined) return true;
  if (declaredType === "integer") return typeof value === "number" && Number.isInteger(value);
  if (declaredType === "number") return typeof value === "number";
  if (declaredType === "null") return value === null;
  if (declaredType === "string") return typeof value === "string";
  if (declaredType === "boolean") return typeof value === "boolean";
  return false;
}

function describeLiteralValue(value: StepSchemaScalar): string {
  if (value === null) return "null";
  if (typeof value === "number" && Number.isInteger(value)) return "integer";
  return typeof value;
}

function describeType(schema: StepPropertySchema): string {
  const literalValues = allowedLiteralValues(schema);
  const literalSuffix = literalValues === undefined ? "" : `:${literalValues.map((value) => JSON.stringify(value)).join("|")}`;
  if (schema.type === "array" && schema.items?.type) {
    return `array<${schema.items.type}>${literalSuffix}`;
  }
  return `${schema.type ?? "unknown"}${literalSuffix}`;
}

// ---------------------------------------------------------------------------
// Convenience wrapper
// ---------------------------------------------------------------------------

/**
 * Validates sockets and throws SocketValidationError if any errors are found.
 * Warnings are surfaced in the error's result but do not cause a throw.
 */
export function assertSocketsValid(
  steps: readonly TypedStepDefinition[],
  initial_keys?: readonly string[]
): void {
  const result = validateSockets(steps, initial_keys);
  if (!result.valid) {
    const summary = result.errors
      .map((e) => `[${e.code} @ ${e.step_name}] ${e.message}`)
      .join("; ");
    throw new SocketValidationError(summary, result);
  }
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class SocketValidationError extends Error {
  readonly result: SocketValidationResult;

  constructor(message: string, result: SocketValidationResult) {
    super(message);
    this.name = "SocketValidationError";
    this.result = result;
  }
}
