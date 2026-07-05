import type { JsonValue } from "../src/types.js";

export type TypedAssertionOperator = "exists" | "equals" | "includes" | "matches" | "gte" | "lte" | "type";
export type JsonTypeName = "string" | "number" | "boolean" | "object" | "array" | "null";

export interface TypedAssertion {
  readonly name?: string;
  readonly path: string;
  readonly op: TypedAssertionOperator;
  readonly value?: JsonValue;
  readonly pattern?: string;
}

export interface TypedAssertionSignal {
  readonly name: string;
  readonly path: string;
  readonly op: TypedAssertionOperator;
  readonly passed: boolean;
  readonly expected?: JsonValue | string | undefined;
  readonly actual?: JsonValue | JsonTypeName | "undefined" | undefined;
  readonly reason: string;
}

export interface TypedAssertionReport {
  readonly passed: boolean;
  readonly score: number;
  readonly signals: readonly TypedAssertionSignal[];
  readonly assertion_count: number;
  readonly failed_count: number;
}

export function scoreTypedAssertions(
  output: string | JsonValue,
  assertions: readonly TypedAssertion[],
  minScore = 1
): TypedAssertionReport {
  const parsed = parseOutput(output);
  if (!parsed.ok) {
    return {
      passed: false,
      score: 0,
      assertion_count: assertions.length,
      failed_count: assertions.length,
      signals: assertions.map((assertion, index) => ({
        name: assertion.name ?? `assertion_${String(index + 1)}`,
        path: assertion.path,
        op: assertion.op,
        passed: false,
        expected: assertion.value ?? assertion.pattern,
        reason: parsed.error
      }))
    };
  }

  const signals = assertions.map((assertion, index) => evaluateAssertion(parsed.value, assertion, index));
  const passedSignals = signals.filter((signal) => signal.passed).length;
  const score = assertions.length === 0 ? 1 : passedSignals / assertions.length;
  return {
    passed: score >= minScore && signals.every((signal) => signal.passed),
    score,
    assertion_count: assertions.length,
    failed_count: signals.length - passedSignals,
    signals
  };
}

function parseOutput(output: string | JsonValue): { ok: true; value: JsonValue } | { ok: false; error: string } {
  if (typeof output !== "string") return { ok: true, value: output };
  try {
    return { ok: true, value: JSON.parse(output) as JsonValue };
  } catch {
    return { ok: false, error: "typed_assertion requires JSON output or a structured value." };
  }
}

function evaluateAssertion(root: JsonValue, assertion: TypedAssertion, index: number): TypedAssertionSignal {
  const name = assertion.name ?? `assertion_${String(index + 1)}`;
  const resolved = resolvePath(root, assertion.path);
  const expected = assertion.value ?? assertion.pattern;

  if (!resolved.found && assertion.op !== "exists") {
    return { name, path: assertion.path, op: assertion.op, passed: false, expected, reason: "Path was not present." };
  }

  const actual = resolved.value;
  switch (assertion.op) {
    case "exists":
      return {
        name,
        path: assertion.path,
        op: assertion.op,
        passed: resolved.found,
        actual,
        reason: resolved.found ? "Path exists." : "Path was not present."
      };
    case "equals": {
      const passed = JSON.stringify(actual) === JSON.stringify(assertion.value);
      return { name, path: assertion.path, op: assertion.op, passed, expected: assertion.value, actual, reason: passed ? "Value matched exactly." : "Value did not match exactly." };
    }
    case "includes": {
      const passed = includesValue(actual, assertion.value);
      return { name, path: assertion.path, op: assertion.op, passed, expected: assertion.value, actual, reason: passed ? "Value included expected item." : "Value did not include expected item." };
    }
    case "matches": {
      const pattern = assertion.pattern ?? String(assertion.value ?? "");
      const passed = typeof actual === "string" && new RegExp(pattern).test(actual);
      return { name, path: assertion.path, op: assertion.op, passed, expected: pattern, actual, reason: passed ? "String matched pattern." : "String did not match pattern." };
    }
    case "gte": {
      const passed = typeof actual === "number" && typeof assertion.value === "number" && actual >= assertion.value;
      return { name, path: assertion.path, op: assertion.op, passed, expected: assertion.value, actual, reason: passed ? "Number was greater than or equal to threshold." : "Number was below threshold or not numeric." };
    }
    case "lte": {
      const passed = typeof actual === "number" && typeof assertion.value === "number" && actual <= assertion.value;
      return { name, path: assertion.path, op: assertion.op, passed, expected: assertion.value, actual, reason: passed ? "Number was less than or equal to threshold." : "Number was above threshold or not numeric." };
    }
    case "type": {
      const actualType = jsonType(actual);
      const passed = actualType === assertion.value;
      return { name, path: assertion.path, op: assertion.op, passed, expected: String(assertion.value), actual: actualType, reason: passed ? "JSON type matched." : `JSON type was ${actualType}.` };
    }
  }
}

function resolvePath(root: JsonValue, path: string): { found: boolean; value?: JsonValue | undefined } {
  if (path === "$" || path === "") return { found: true, value: root };
  const parts = path.replace(/^\$\.?/, "").split(".").filter(Boolean);
  let current: JsonValue | undefined = root;
  for (const part of parts) {
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { found: false };
      current = current[index];
      continue;
    }
    if (current !== null && typeof current === "object" && part in current) {
      current = current[part];
      continue;
    }
    return { found: false };
  }
  return { found: true, value: current };
}

function includesValue(actual: JsonValue | undefined, expected: JsonValue | undefined): boolean {
  if (typeof actual === "string" && typeof expected === "string") return actual.includes(expected);
  if (Array.isArray(actual)) return actual.some((item) => JSON.stringify(item) === JSON.stringify(expected));
  return false;
}

function jsonType(value: JsonValue | undefined): JsonTypeName | "undefined" {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "undefined";
  }
}
