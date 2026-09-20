/**
 * Demonstrates state-schema-validator against a soul with state_schema frontmatter.
 *
 * Run: tsx tools/state-schema-validator/examples/demo.ts
 */

import {
  checkCoverage,
  checkType,
  parseStateSchemaFromMarkdown,
  validateState
} from "../src/index.js";

// ─── Example soul content (inline) ───────────────────────────────────────────

const SOUL_WITH_SCHEMA = `---
name: research-agent
version: 0.1.0
provider_hint: anthropic
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report: "{ passed: boolean, issues: string[] }"
  stage_log: "{ stage: string, status: string, error?: string }[]"
  attempt_count: number
  completed?: boolean
refuses:
  - fabricating citations
---

# Identity

A research agent that writes drafts.
`;

console.log("=== Parsing state_schema from soul markdown ===");
const schema = parseStateSchemaFromMarkdown(SOUL_WITH_SCHEMA);
if (!schema) {
  console.error("No state_schema found — check frontmatter format.");
  process.exit(1);
}
console.log("Declared fields:", Object.keys(schema.fields).join(", "));
console.log("Optional keys:", [...schema.optionalKeys].join(", ") || "(none)");

// ─── Example 1: Valid state ───────────────────────────────────────────────────

console.log("\n=== Example 1: Valid state ===");
const validState = {
  research_findings: ["finding A", "finding B"],
  draft: "Here is the draft...",
  fact_check_report: { passed: true, issues: [] },
  stage_log: [{ stage: "research", status: "done" }],
  attempt_count: 2
};
const result1 = validateState(validState, schema);
console.log(`valid: ${result1.valid}, errors: ${result1.errors.length}, warnings: ${result1.warnings.length}`);

// ─── Example 2: Missing required key ─────────────────────────────────────────

console.log("\n=== Example 2: Missing required key ===");
const missingKey = {
  research_findings: ["finding A"],
  // draft is missing
  fact_check_report: { passed: true, issues: [] },
  stage_log: [],
  attempt_count: 1
};
const result2 = validateState(missingKey, schema);
console.log(`valid: ${result2.valid}`);
result2.errors.forEach((e) => console.log(`  [${e.code}] ${e.message}`));

// ─── Example 3: Type mismatch ─────────────────────────────────────────────────

console.log("\n=== Example 3: Type mismatch (draft is number, attempt_count is string) ===");
const typeMismatch = {
  research_findings: ["finding A"],
  draft: 42, // should be string
  fact_check_report: { passed: true, issues: [] },
  stage_log: [],
  attempt_count: "two" // should be number
};
const result3 = validateState(typeMismatch, schema);
console.log(`valid: ${result3.valid}`);
result3.errors.forEach((e) => console.log(`  [${e.code}] ${e.message}`));

// ─── Example 4: Undeclared key warning ───────────────────────────────────────

console.log("\n=== Example 4: Undeclared key (warning) ===");
const undeclared = {
  research_findings: ["finding A"],
  draft: "draft...",
  fact_check_report: { passed: true, issues: [] },
  stage_log: [],
  attempt_count: 1,
  secret_key: "this is not declared in schema" // undeclared
};
const result4 = validateState(undeclared, schema);
console.log(`valid: ${result4.valid}, warnings: ${result4.warnings.length}`);
result4.warnings.forEach((w) => console.log(`  [${w.code}] ${w.message}`));

// ─── Example 5: Optional key absent ──────────────────────────────────────────

console.log("\n=== Example 5: Optional key absent (no error) ===");
const noOptional = {
  research_findings: ["finding A"],
  draft: "draft...",
  fact_check_report: { passed: true, issues: [] },
  stage_log: [],
  attempt_count: 1
  // completed is optional → no error
};
const result5 = validateState(noOptional, schema);
console.log(`valid: ${result5.valid}, errors: ${result5.errors.length}`);

// ─── Example 6: Coverage check ───────────────────────────────────────────────

console.log("\n=== Example 6: Coverage check ===");
const observedWrites = ["research_findings", "draft", "attempt_count"]; // 3 of 5 written
const coverage = checkCoverage(schema, observedWrites);
console.log(`fullCoverage: ${coverage.fullCoverage}`);
console.log(`covered (${coverage.covered.size}): ${[...coverage.covered].join(", ")}`);
console.log(`missing (${coverage.missing.size}): ${[...coverage.missing].join(", ")}`);
console.log(`undeclared (${coverage.undeclared.size}): ${[...coverage.undeclared].join(", ")}`);

// ─── Example 7: Primitive type checks ────────────────────────────────────────

console.log("\n=== Example 7: checkType primitives ===");
const cases: Array<[unknown, string, boolean]> = [
  ["hello", "string", true],
  [42, "string", false],
  [42, "number", true],
  [true, "boolean", true],
  [null, "null", true],
  [["a", "b"], "string[]", true],
  [["a", 1], "string[]", false],
  [{ x: 1 }, "object", true],
  [[], "object", false],
  [{ passed: true, issues: [] }, "{ passed: boolean, issues: string[] }", true],
  [{ passed: "yes", issues: [] }, "{ passed: boolean, issues: string[] }", false],
  ["anything", "unknown", true]
];
for (const [value, type, expected] of cases) {
  const actual = checkType(value, type);
  const marker = actual === expected ? "✓" : "✗";
  console.log(`  ${marker} checkType(${JSON.stringify(value)}, "${type}") = ${actual}`);
}
