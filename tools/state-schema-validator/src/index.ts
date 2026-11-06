/**
 * tools/state-schema-validator — typed state schema validation for soulforge agents.
 *
 * Implements the Typed State Schema pattern from ARCHITECTURE.md (§ "Typed State Schema"),
 * informed by Haystack's state_schema agent contract (research/2026-05-28-haystack.md).
 *
 * A soul declares state_schema in frontmatter:
 *
 *   state_schema:
 *     research_findings: string[]
 *     draft: string
 *     fact_check_report: "{ passed: boolean, issues: string[] }"
 *     stage_log: "{ stage: string, status: string, error?: string }[]"
 *
 * This module:
 *   1. Parses state_schema from soul frontmatter markdown.
 *   2. Validates a runtime state object against the declared types.
 *   3. Checks coverage: which declared keys were written vs. missing.
 *
 * Type strings use TypeScript-compatible notation. Inline object shapes are
 * validated one level deep, including primitive array fields and optional
 * properties. Nested object fields are checked as objects without recursive
 * field validation.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// ─── Type declarations ────────────────────────────────────────────────────────

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * Parsed state_schema: a map from key name to type string.
 * Keys that end with "?" in the declaration are optional.
 */
export interface StateSchemaDeclaration {
  /** Map of key name → type string (e.g. "string[]", "number", "object") */
  readonly fields: Readonly<Record<string, string>>;
  /** Keys that are optional (declared with "?" suffix) */
  readonly optionalKeys: ReadonlySet<string>;
}

export interface StateSchemaIssue {
  readonly kind: "error" | "warning";
  readonly code: string;
  readonly key: string;
  readonly message: string;
}

export interface StateValidationResult {
  /** True iff no errors (warnings are allowed). */
  readonly valid: boolean;
  readonly issues: readonly StateSchemaIssue[];
  readonly errors: readonly StateSchemaIssue[];
  readonly warnings: readonly StateSchemaIssue[];
}

export interface StateCoverageResult {
  /** Keys declared in state_schema that were written at least once. */
  readonly covered: ReadonlySet<string>;
  /** Keys declared in state_schema that were never written. */
  readonly missing: ReadonlySet<string>;
  /** Keys written that are not in the state_schema. */
  readonly undeclared: ReadonlySet<string>;
  /** True iff all required (non-optional) declared keys are covered. */
  readonly fullCoverage: boolean;
}

export interface ShapeValidationIssue {
  readonly code: "SHAPE_MISSING_REQUIRED_FIELD" | "SHAPE_FIELD_TYPE_MISMATCH";
  readonly path: string;
  readonly expected: string;
  readonly actual?: string;
}

export type StateSchemaChangeCode =
  | "REQUIRED_KEY_REMOVED"
  | "REQUIRED_KEY_ADDED"
  | "OPTIONALITY_CHANGED"
  | "TYPE_CHANGED"
  | "OPTIONAL_KEY_REMOVED";

export interface StateSchemaChange {
  readonly code: StateSchemaChangeCode;
  readonly key: string;
  readonly breaking: boolean;
  readonly message: string;
  readonly before?: string;
  readonly after?: string;
}

export interface StateSchemaCompatibilityResult {
  readonly compatible: boolean;
  readonly changes: readonly StateSchemaChange[];
  readonly breakingChanges: readonly StateSchemaChange[];
}

/** Compare declarations before deploying a soul or resuming persisted state. */
export function compareStateSchemas(
  before: StateSchemaDeclaration,
  after: StateSchemaDeclaration
): StateSchemaCompatibilityResult {
  const changes: StateSchemaChange[] = [];
  const keys = [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])].sort();
  for (const key of keys) {
    const beforeType = before.fields[key];
    const afterType = after.fields[key];
    const beforeOptional = before.optionalKeys.has(key);
    const afterOptional = after.optionalKeys.has(key);
    if (beforeType === undefined) {
      const breaking = !afterOptional;
      changes.push({
        code: breaking ? "REQUIRED_KEY_ADDED" : "OPTIONALITY_CHANGED",
        key,
        breaking,
        message: breaking ? `Required state key added: ${key}` : `Optional state key added: ${key}`
      });
    } else if (afterType === undefined) {
      const breaking = !beforeOptional;
      changes.push({ code: breaking ? "REQUIRED_KEY_REMOVED" : "OPTIONAL_KEY_REMOVED", key, breaking, before: beforeType, message: breaking ? `Required state key removed: ${key}` : `Optional state key removed: ${key}` });
    } else {
      if (beforeType !== afterType) changes.push({ code: "TYPE_CHANGED", key, breaking: true, before: beforeType, after: afterType, message: `State key type changed: ${key} (${beforeType} → ${afterType})` });
      if (beforeOptional !== afterOptional) {
        const breaking = beforeOptional && !afterOptional;
        changes.push({ code: "OPTIONALITY_CHANGED", key, breaking, before: beforeOptional ? "optional" : "required", after: afterOptional ? "optional" : "required", message: breaking ? `State key became required: ${key}` : `State key became optional: ${key}` });
      }
    }
  }
  const breakingChanges = changes.filter((change) => change.breaking);
  return { compatible: breakingChanges.length === 0, changes, breakingChanges };
}

// ─── Frontmatter parser ───────────────────────────────────────────────────────

/**
 * Extract state_schema from a soul markdown file.
 *
 * Supports both inline scalars and quoted strings:
 *   key: string
 *   key: "string[]"
 *   key: "{ passed: boolean, issues: string[] }"
 *
 * Optional keys are declared with a trailing "?" on the key name:
 *   key?: string
 */
export function parseSoulStateSchema(markdownPath: string): StateSchemaDeclaration | null {
  const absolutePath = resolve(markdownPath);
  const raw = readFileSync(absolutePath, "utf8");
  return parseStateSchemaFromMarkdown(raw);
}

/**
 * Extract state_schema from raw markdown content (no file I/O).
 * Useful in tests and for content passed as strings.
 */
export function parseStateSchemaFromMarkdown(raw: string): StateSchemaDeclaration | null {
  const lines = raw.split(/\r?\n/);
  if (lines[0] !== "---") return null;
  const fmEnd = lines.findIndex((line, i) => i > 0 && line === "---");
  if (fmEnd === -1) return null;

  const fields: Record<string, string> = {};
  const optionalKeys = new Set<string>();
  let inStateSchema = false;

  for (let i = 1; i < fmEnd; i++) {
    const line = lines[i];
    if (line === undefined) continue;

    // Detect the state_schema: block start
    if (/^state_schema:\s*$/.test(line)) {
      inStateSchema = true;
      continue;
    }

    // Stop if we hit a new top-level key
    if (inStateSchema && /^[a-zA-Z_][a-zA-Z0-9_]*[?]?:\s/.test(line)) {
      inStateSchema = false;
    }

    // Parse nested keys under state_schema (2-space indent)
    if (inStateSchema && /^\s{2}[a-zA-Z_]/.test(line)) {
      const match = /^\s{2}([a-zA-Z_][a-zA-Z0-9_]*)(\?)?\s*:\s*(.*)$/.exec(line);
      if (match) {
        const keyName = match[1] as string;
        const isOptional = match[2] === "?";
        // Strip optional surrounding quotes from value
        const rawValue = (match[3] ?? "").trim().replace(/^"(.*)"$/, "$1").trim();
        if (keyName && rawValue) {
          fields[keyName] = rawValue;
          if (isOptional) optionalKeys.add(keyName);
        }
      }
    }
  }

  if (Object.keys(fields).length === 0) return null;
  return { fields, optionalKeys };
}

// ─── Type checking ────────────────────────────────────────────────────────────

/**
 * Check whether a runtime value matches a declared type string.
 *
 * Supported type strings:
 *   string, number, boolean, null, unknown, any
 *   string[], number[], boolean[], object[]
 *   <type>[] → any array (element checks only for primitive arrays)
 *   object, { ... }  → non-null non-array object; inline shapes validate fields
 */
export function describeValueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

interface ParsedShapeField {
  readonly key: string;
  readonly optional: boolean;
  readonly type: string;
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let braceDepth = 0;

  for (const char of input) {
    if (char === "{") braceDepth += 1;
    if (char === "}") braceDepth = Math.max(0, braceDepth - 1);
    if (char === delimiter && braceDepth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseInlineShape(typeStr: string): ParsedShapeField[] | null {
  const t = typeStr.trim();
  if (!t.startsWith("{") || !t.endsWith("}")) return null;

  const body = t.slice(1, -1).trim();
  if (!body) return [];

  const fields: ParsedShapeField[] = [];
  for (const part of splitTopLevel(body, ",")) {
    const colon = part.indexOf(":");
    if (colon === -1) return null;

    const rawKey = part.slice(0, colon).trim();
    const rawType = part.slice(colon + 1).trim();
    const match = /^([a-zA-Z_][a-zA-Z0-9_]*)(\?)?$/.exec(rawKey);
    if (!match || !rawType) return null;

    fields.push({ key: match[1] as string, optional: match[2] === "?", type: rawType });
  }

  return fields;
}

export function validateInlineShape(
  value: unknown,
  typeStr: string,
  path = "state"
): readonly ShapeValidationIssue[] {
  const fields = parseInlineShape(typeStr);
  if (!fields) return [];

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [
      { code: "SHAPE_FIELD_TYPE_MISMATCH", path, expected: typeStr, actual: describeValueType(value) }
    ];
  }

  const obj = value as Record<string, unknown>;
  const issues: ShapeValidationIssue[] = [];
  for (const field of fields) {
    const fieldPath = `${path}.${field.key}`;
    if (!(field.key in obj)) {
      if (!field.optional) {
        issues.push({ code: "SHAPE_MISSING_REQUIRED_FIELD", path: fieldPath, expected: field.type });
      }
      continue;
    }

    const fieldValue = obj[field.key];
    if (!checkType(fieldValue, field.type)) {
      issues.push({
        code: "SHAPE_FIELD_TYPE_MISMATCH",
        path: fieldPath,
        expected: field.type,
        actual: describeValueType(fieldValue)
      });
    }
  }

  return issues;
}

export function checkType(value: unknown, typeStr: string): boolean {
  const t = typeStr.trim();

  // Passthrough types
  if (t === "unknown" || t === "any") return true;

  // Null
  if (t === "null") return value === null;

  // Primitives
  if (t === "string") return typeof value === "string";
  if (t === "number") return typeof value === "number";
  if (t === "boolean") return typeof value === "boolean";

  // Arrays: "type[]" or "{ ... }[]" — must check before object/startsWith("{")
  // so that "{ ... }[]" is treated as array, not object.
  if (t.endsWith("[]")) {
    if (!Array.isArray(value)) return false;
    const elementType = t.slice(0, -2).trim();
    // Skip element checks for complex inner types — just verify it's an array
    if (elementType.startsWith("{") || elementType === "object") return true;
    if (elementType === "unknown" || elementType === "any") return true;
    // For primitive element types, check all elements
    return (value as unknown[]).every((el) => checkType(el, elementType));
  }

  // Objects (plain object or inline shape notation)
  if (t === "object") {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  if (t.startsWith("{") && t.endsWith("}")) {
    return validateInlineShape(value, t).length === 0;
  }

  // Union types (simple "A | B" only, no deep parsing)
  if (t.includes("|")) {
    const parts = t.split("|").map((p) => p.trim());
    return parts.some((part) => checkType(value, part));
  }

  // Fallthrough: unknown type string → treat as object
  return typeof value === "object" && value !== null;
}

// ─── Validator ────────────────────────────────────────────────────────────────

/**
 * Validate a runtime state object against a parsed StateSchemaDeclaration.
 *
 * Checks:
 * - All required (non-optional) declared keys are present.
 * - Present keys have values matching the declared type.
 * - Warns about undeclared keys in the state object.
 */
export function validateState(
  state: Record<string, unknown>,
  schema: StateSchemaDeclaration
): StateValidationResult {
  const issues: StateSchemaIssue[] = [];
  const stateKeys = new Set(Object.keys(state));

  // Check each declared key
  for (const [key, typeStr] of Object.entries(schema.fields)) {
    const isOptional = schema.optionalKeys.has(key);

    if (!(key in state)) {
      if (!isOptional) {
        issues.push({
          kind: "error",
          code: "MISSING_REQUIRED_KEY",
          key,
          message: `Required state key "${key}" (type: ${typeStr}) is not present.`
        });
      }
      // Optional missing → no issue
      continue;
    }

    const value = state[key];
    if (!checkType(value, typeStr)) {
      const actual = describeValueType(value);
      issues.push({
        kind: "error",
        code: "TYPE_MISMATCH",
        key,
        message: `State key "${key}": expected ${typeStr}, got ${actual}.`
      });
    }

    const shapeIssues = validateInlineShape(value, typeStr, key);
    for (const shapeIssue of shapeIssues) {
      if (shapeIssue.path === key && shapeIssue.code === "SHAPE_FIELD_TYPE_MISMATCH") continue;
      issues.push({
        kind: "error",
        code: shapeIssue.code,
        key,
        message:
          shapeIssue.code === "SHAPE_MISSING_REQUIRED_FIELD"
            ? `State key "${key}": required field "${shapeIssue.path}" (type: ${shapeIssue.expected}) is missing.`
            : `State key "${key}": field "${shapeIssue.path}" expected ${shapeIssue.expected}, got ${shapeIssue.actual}.`
      });
    }
  }

  // Warn about undeclared keys
  for (const key of stateKeys) {
    if (!(key in schema.fields)) {
      issues.push({
        kind: "warning",
        code: "UNDECLARED_KEY",
        key,
        message: `State key "${key}" is not declared in state_schema.`
      });
    }
  }

  const errors = issues.filter((i) => i.kind === "error");
  const warnings = issues.filter((i) => i.kind === "warning");
  return {
    valid: errors.length === 0,
    issues,
    errors,
    warnings
  };
}

// ─── Coverage checker ─────────────────────────────────────────────────────────

/**
 * Check state key coverage: which declared keys were written across an agent run.
 *
 * Usage:
 *   After a run, collect all state keys that were ever written (e.g. from
 *   observability events or final state object). Pass them as `observedWrites`.
 *   This tells you which declared keys were never touched.
 *
 * @param schema        Parsed state_schema declaration.
 * @param observedWrites Set of key names that were written during the run.
 */
export function checkCoverage(
  schema: StateSchemaDeclaration,
  observedWrites: Iterable<string>
): StateCoverageResult {
  const declaredKeys = new Set(Object.keys(schema.fields));
  const writtenKeys = new Set(observedWrites);

  const covered = new Set<string>();
  const missing = new Set<string>();
  const undeclared = new Set<string>();

  for (const key of declaredKeys) {
    if (writtenKeys.has(key)) {
      covered.add(key);
    } else {
      missing.add(key);
    }
  }

  for (const key of writtenKeys) {
    if (!declaredKeys.has(key)) {
      undeclared.add(key);
    }
  }

  // Full coverage = all required keys covered
  const requiredMissing = [...missing].filter((k) => !schema.optionalKeys.has(k));
  const fullCoverage = requiredMissing.length === 0;

  return { covered, missing, undeclared, fullCoverage };
}

// ─── Convenience: validate from soul file ─────────────────────────────────────

export interface SoulStateValidationResult extends StateValidationResult {
  readonly soulPath: string;
  readonly schemaFound: boolean;
}

/**
 * One-shot: load a soul file, parse its state_schema, and validate a state object.
 * Returns schemaFound=false if the soul has no state_schema declaration.
 */
export function validateStateFromSoul(
  soulPath: string,
  state: Record<string, unknown>
): SoulStateValidationResult {
  const schema = parseSoulStateSchema(soulPath);
  if (!schema) {
    return {
      soulPath,
      schemaFound: false,
      valid: true,
      issues: [],
      errors: [],
      warnings: []
    };
  }
  const result = validateState(state, schema);
  return { ...result, soulPath, schemaFound: true };
}
