import { describe, expect, it } from "vitest";
import { scoreStateSchemaRuntime } from "./state-schema-runtime.js";

const SOUL = `---
name: pipeline
state_schema:
  findings: string[]
  draft: string
  approved?: boolean
---
# Pipeline
`;

describe("scoreStateSchemaRuntime", () => {
  it("validates the final snapshot and aggregates incremental writes", () => {
    const report = scoreStateSchemaRuntime(SOUL, [
      { type: "state_write", writes: ["findings"] },
      { type: "state_write", writes: ["draft"] },
      { type: "state_snapshot", state_snapshot: { findings: ["a"], draft: "ready" } },
    ]);

    expect(report.passed).toBe(true);
    expect(report.writtenKeys).toEqual(["draft", "findings"]);
    expect(report.missingWrites).toEqual([]);
  });

  it("fails on a malformed final state and missing required writes", () => {
    const report = scoreStateSchemaRuntime(SOUL, [
      { type: "state_write", writes: ["findings"] },
      { type: "state_snapshot", state: { findings: "not-an-array" } },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_write");
    expect(report.issues.map((issue) => issue.code)).toContain("state_validation");
  });

  it("accepts JSONL traces and rejects absent schemas", () => {
    const valid = scoreStateSchemaRuntime(SOUL, '{"state":{"findings":[],"draft":"ok"}}');
    expect(valid.passed).toBe(true);

    const missing = scoreStateSchemaRuntime("---\nname: no-state\n---\n", []);
    expect(missing.schemaFound).toBe(false);
    expect(missing.issues[0]?.code).toBe("missing_schema");
  });
});
