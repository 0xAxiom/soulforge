/**
 * memory/src/state-schema.ts — runtime validation for soul-declared state_schema.
 *
 * SoulForge souls can declare typed state keys in frontmatter so endpoint
 * harnesses and workflow runners can catch state corruption before it leaks into
 * later tool calls. This module is deliberately small and deterministic: it
 * parses the markdown frontmatter contract and validates a plain state snapshot
 * against the declared keys.
 */

export type StateValue = unknown;
export type StateSnapshot = Record<string, StateValue>;

export interface StateSchemaField {
  readonly key: string;
  readonly type: string;
  readonly optional: boolean;
}

export interface StateSchemaDeclaration {
  readonly fields: readonly StateSchemaField[];
}

export type StateSchemaIssueCode =
  | "missing_required_key"
  | "invalid_type"
  | "unknown_key"
  | "delete_required_key"
  | "unsupported_type";

export interface StateSchemaIssue {
  readonly code: StateSchemaIssueCode;
  readonly key: string;
  readonly expected?: string;
  readonly actual?: string;
  readonly message: string;
}

export interface StateSchemaValidationOptions {
  /**
   * When true, keys present in state but absent from the schema are warnings.
   * Default: true, because state snapshots often include harness metadata.
   */
  readonly allowUnknownKeys?: boolean;
}

export interface StateWritePatch {
  readonly set?: StateSnapshot;
  readonly deleteKeys?: readonly string[];
}

export interface StateSchemaValidationReport {
  readonly ok: boolean;
  readonly checked_key_count: number;
  readonly issue_count: number;
  readonly issues: readonly StateSchemaIssue[];
}

/** Parse a `state_schema:` block from soul markdown frontmatter. */
export function parseSoulStateSchema(content: string): StateSchemaDeclaration | null {
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") return null;

  const frontmatterEnd = lines.findIndex((line, index) => index > 0 && line === "---");
  if (frontmatterEnd === -1) return null;

  const fields: StateSchemaField[] = [];
  let inStateSchema = false;

  for (let index = 1; index < frontmatterEnd; index++) {
    const line = lines[index];
    if (line === undefined) continue;

    if (/^state_schema:\s*$/.test(line)) {
      inStateSchema = true;
      continue;
    }

    if (inStateSchema && /^[A-Za-z_]/.test(line)) {
      inStateSchema = false;
    }

    if (!inStateSchema) continue;

    const match = /^\s{2,}([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$/.exec(line);
    if (!match) continue;

    const key = match[1];
    const optional = match[2] === "?";
    const rawType = match[3]?.trim() ?? "";
    if (!key || rawType.length === 0) continue;

    fields.push({
      key,
      optional,
      type: unquote(rawType)
    });
  }

  return fields.length > 0 ? { fields } : null;
}

/** Validate a state snapshot against a parsed state_schema declaration. */
export function validateStateSnapshot(
  schema: StateSchemaDeclaration,
  state: StateSnapshot,
  options: StateSchemaValidationOptions = {}
): StateSchemaValidationReport {
  const { allowUnknownKeys = true } = options;
  const issues: StateSchemaIssue[] = [];
  const declaredKeys = new Set(schema.fields.map((field) => field.key));

  for (const field of schema.fields) {
    if (!(field.key in state)) {
      if (!field.optional) {
        issues.push({
          code: "missing_required_key",
          key: field.key,
          expected: field.type,
          actual: "missing",
          message: `Missing required state key '${field.key}' (${field.type}).`
        });
      }
      continue;
    }

    const value = state[field.key];
    const result = matchesType(value, field.type);
    if (!result.supported) {
      issues.push({
        code: "unsupported_type",
        key: field.key,
        expected: field.type,
        actual: describeValue(value),
        message: `Unsupported state_schema type '${field.type}' for key '${field.key}'.`
      });
      continue;
    }

    if (!result.ok) {
      issues.push({
        code: "invalid_type",
        key: field.key,
        expected: field.type,
        actual: describeValue(value),
        message: `State key '${field.key}' expected ${field.type}, received ${describeValue(value)}.`
      });
    }
  }

  if (!allowUnknownKeys) {
    for (const key of Object.keys(state)) {
      if (!declaredKeys.has(key)) {
        issues.push({
          code: "unknown_key",
          key,
          message: `State key '${key}' is not declared in state_schema.`
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    checked_key_count: schema.fields.length,
    issue_count: issues.length,
    issues
  };
}

/**
 * Validate a state-write patch before it mutates a session snapshot.
 *
 * Haystack-style state contracts are most useful before execution: specialists
 * can prove their `set` values match declared types and that they are not
 * deleting required handoff keys before `SessionStore.writeState()` persists the
 * patch.
 */
export function validateStateWritePatch(
  schema: StateSchemaDeclaration,
  patch: StateWritePatch,
  options: StateSchemaValidationOptions = {}
): StateSchemaValidationReport {
  const { allowUnknownKeys = true } = options;
  const issues: StateSchemaIssue[] = [];
  const fieldByKey = new Map(schema.fields.map((field) => [field.key, field]));
  const checkedKeys = new Set<string>();

  for (const [key, value] of Object.entries(patch.set ?? {})) {
    checkedKeys.add(key);
    const field = fieldByKey.get(key);
    if (field === undefined) {
      if (!allowUnknownKeys) {
        issues.push({
          code: "unknown_key",
          key,
          message: `State key '${key}' is not declared in state_schema.`
        });
      }
      continue;
    }

    const result = matchesType(value, field.type);
    if (!result.supported) {
      issues.push({
        code: "unsupported_type",
        key,
        expected: field.type,
        actual: describeValue(value),
        message: `Unsupported state_schema type '${field.type}' for key '${key}'.`
      });
      continue;
    }

    if (!result.ok) {
      issues.push({
        code: "invalid_type",
        key,
        expected: field.type,
        actual: describeValue(value),
        message: `State key '${key}' expected ${field.type}, received ${describeValue(value)}.`
      });
    }
  }

  for (const key of patch.deleteKeys ?? []) {
    checkedKeys.add(key);
    const field = fieldByKey.get(key);
    if (field === undefined) {
      if (!allowUnknownKeys) {
        issues.push({
          code: "unknown_key",
          key,
          message: `State key '${key}' is not declared in state_schema.`
        });
      }
      continue;
    }

    if (!field.optional) {
      issues.push({
        code: "delete_required_key",
        key,
        expected: field.type,
        actual: "deleted",
        message: `Cannot delete required state key '${key}' (${field.type}).`
      });
    }
  }

  return {
    ok: issues.length === 0,
    checked_key_count: checkedKeys.size,
    issue_count: issues.length,
    issues
  };
}

/** Convenience helper: parse a soul and validate state in one call. */
export function validateSoulStateSnapshot(
  soulContent: string,
  state: StateSnapshot,
  options: StateSchemaValidationOptions = {}
): StateSchemaValidationReport | null {
  const schema = parseSoulStateSchema(soulContent);
  if (schema === null) return null;
  return validateStateSnapshot(schema, state, options);
}

interface TypeMatch {
  readonly ok: boolean;
  readonly supported: boolean;
}

function matchesType(value: unknown, type: string): TypeMatch {
  const normalized = type.trim();

  if (normalized.endsWith("[]")) {
    const inner = normalized.slice(0, -2).trim();
    if (!Array.isArray(value)) return { ok: false, supported: true };
    const results = value.map((item) => matchesType(item, inner));
    return {
      ok: results.every((result) => result.supported && result.ok),
      supported: results.every((result) => result.supported)
    };
  }

  if (normalized.includes("|")) {
    const branches = normalized.split("|").map((part) => part.trim()).filter(Boolean);
    const results = branches.map((branch) => matchesType(value, branch));
    return {
      ok: results.some((result) => result.supported && result.ok),
      supported: results.some((result) => result.supported)
    };
  }

  switch (normalized) {
    case "string":
      return { ok: typeof value === "string", supported: true };
    case "number":
      return { ok: typeof value === "number" && Number.isFinite(value), supported: true };
    case "boolean":
      return { ok: typeof value === "boolean", supported: true };
    case "unknown":
    case "JsonValue":
      return { ok: true, supported: true };
    case "null":
      return { ok: value === null, supported: true };
    default:
      break;
  }

  if (/^['"].*['"]$/.test(normalized)) {
    return { ok: value === unquote(normalized), supported: true };
  }

  if (normalized.startsWith("{") && normalized.endsWith("}")) {
    return matchesObjectShape(value, normalized);
  }

  return { ok: false, supported: false };
}

function matchesObjectShape(value: unknown, type: string): TypeMatch {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    return { ok: false, supported: true };
  }

  const body = type.slice(1, -1).trim();
  if (body.length === 0) return { ok: true, supported: true };

  const record = value as Record<string, unknown>;
  const fields = splitObjectFields(body);
  let supported = true;

  for (const field of fields) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$/.exec(field.trim());
    if (!match) return { ok: false, supported: false };

    const key = match[1];
    const optional = match[2] === "?";
    const fieldType = match[3]?.trim() ?? "";
    if (!key || fieldType.length === 0) return { ok: false, supported: false };

    if (!(key in record)) {
      if (optional) continue;
      return { ok: false, supported };
    }

    const result = matchesType(record[key], fieldType);
    supported = supported && result.supported;
    if (!result.supported || !result.ok) return { ok: false, supported };
  }

  return { ok: true, supported };
}

function splitObjectFields(body: string): string[] {
  const fields: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | null = null;

  for (const char of body) {
    if (quote !== null) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }

    if (char === "{") depth++;
    if (char === "}") depth--;

    if ((char === "," || char === ";") && depth === 0) {
      if (current.trim().length > 0) fields.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim().length > 0) fields.push(current.trim());
  return fields;
}

function unquote(value: string): string {
  return value.replace(/^["']|["']$/g, "");
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
