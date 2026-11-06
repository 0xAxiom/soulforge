import { describe, expect, it } from "vitest";

import {
  checkCoverage,
  checkType,
  compareStateSchemas,
  parseStateSchemaFromMarkdown,
  validateInlineShape,
  validateState
} from "./index.js";

const SOUL = `---
name: typed-state-agent
state_schema:
  report: "{ passed: boolean, issues: string[], reviewer?: string }"
  attempts: number
  notes?: string[]
---

# Agent
`;

describe("state-schema-validator", () => {
  it("parses required and optional state_schema fields", () => {
    const schema = parseStateSchemaFromMarkdown(SOUL);
    expect(schema).not.toBeNull();
    expect(schema?.fields).toEqual({
      report: "{ passed: boolean, issues: string[], reviewer?: string }",
      attempts: "number",
      notes: "string[]"
    });
    expect(schema?.optionalKeys.has("notes")).toBe(true);
  });

  it("validates inline object shape fields one level deep", () => {
    expect(checkType({ passed: true, issues: [], reviewer: "melted" }, "{ passed: boolean, issues: string[], reviewer?: string }")).toBe(true);
    expect(checkType({ passed: true }, "{ passed: boolean, issues: string[] }")).toBe(false);
    expect(checkType({ passed: "yes", issues: [] }, "{ passed: boolean, issues: string[] }")).toBe(false);
  });

  it("returns specific shape diagnostics for missing and mistyped fields", () => {
    const issues = validateInlineShape(
      { passed: "yes" },
      "{ passed: boolean, issues: string[], reviewer?: string }",
      "report"
    );
    expect(issues.map((i) => i.code)).toEqual([
      "SHAPE_FIELD_TYPE_MISMATCH",
      "SHAPE_MISSING_REQUIRED_FIELD"
    ]);
    expect(issues.map((i) => i.path)).toEqual(["report.passed", "report.issues"]);
  });

  it("surfaces shape problems through validateState", () => {
    const schema = parseStateSchemaFromMarkdown(SOUL);
    expect(schema).not.toBeNull();
    const result = validateState({ report: { passed: true }, attempts: 1 }, schema!);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "SHAPE_MISSING_REQUIRED_FIELD" && e.key === "report")).toBe(true);
  });

  it("checks coverage without requiring optional keys", () => {
    const schema = parseStateSchemaFromMarkdown(SOUL);
    expect(schema).not.toBeNull();
    const coverage = checkCoverage(schema!, ["report", "attempts", "scratch"]);
    expect(coverage.fullCoverage).toBe(true);
    expect([...coverage.undeclared]).toEqual(["scratch"]);
  });

  it("classifies schema evolution before old state is resumed", () => {
    const before = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: string\n  notes?: string[]\n---`)!;
    const after = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: "{ text: string }"\n  notes?: string[]\n  reviewer: string\n---`)!;
    const result = compareStateSchemas(before, after);
    expect(result.compatible).toBe(false);
    expect(result.breakingChanges.map((change) => change.code)).toEqual(["TYPE_CHANGED", "REQUIRED_KEY_ADDED"]);
  });
});
