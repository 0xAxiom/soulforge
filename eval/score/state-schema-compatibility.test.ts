import { describe, expect, it } from "vitest";
import { parseStateSchemaFromMarkdown } from "../../tools/state-schema-validator/src/index.js";
import { scoreStateSchemaCompatibility } from "./state-schema-compatibility.js";

describe("scoreStateSchemaCompatibility", () => {
  it("passes compatible optional evolution and reports changes", () => {
    const before = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: string\n---`)!;
    const after = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: string\n  reviewer?: string\n---`)!;

    const report = scoreStateSchemaCompatibility(before, after);

    expect(report.passed).toBe(true);
    expect(report.compatible).toBe(true);
    expect(report.breaking_change_count).toBe(0);
    expect(report.changes[0]?.code).toBe("OPTIONALITY_CHANGED");
  });

  it("fails breaking type and required-key changes with actionable issues", () => {
    const before = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: string\n  notes?: string[]\n---`)!;
    const after = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: number\n  reviewer: string\n---`)!;

    const report = scoreStateSchemaCompatibility(before, after);

    expect(report.passed).toBe(false);
    expect(report.compatible).toBe(false);
    expect(report.breaking_change_count).toBe(2);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "OPTIONAL_KEY_REMOVED",
      "TYPE_CHANGED",
      "REQUIRED_KEY_ADDED"
    ]);
  });

  it("fails closed when a schema is missing", () => {
    const schema = parseStateSchemaFromMarkdown(`---\nstate_schema:\n  report: string\n---`)!;
    const report = scoreStateSchemaCompatibility(schema, null);

    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("SCHEMA_MISSING");
  });
});
