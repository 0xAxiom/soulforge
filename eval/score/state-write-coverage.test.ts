import { describe, expect, it } from "vitest";
import type { SoulMetadata } from "../src/types.js";
import { extractRequiredStateKeys, scoreStateWriteCoverage } from "./state-write-coverage.js";

const soul: SoulMetadata = {
  name: "research-pipeline",
  version: "1.0.0",
  soul_version: "research-pipeline@1.0.0",
  refuses: [],
  path: "souls/examples/research-pipeline.md",
  content: `---
name: research-pipeline
state_schema:
  research_findings: string[]
  draft: string
state_keys_written:
  - fact_check_report
---
# Research Pipeline`
};

describe("scoreStateWriteCoverage", () => {
  it("passes when every declared state key is written", () => {
    const report = scoreStateWriteCoverage(soul, [
      { type: "state_write", state_key: "research_findings", content: ["one"] },
      { type: "checkpoint_write", writes: [{ key: "draft", value: "draft text" }] },
      { type: "memory_put", content: { state_key: "fact_check_report", value: { passed: true } } }
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.required_keys).toEqual(["draft", "fact_check_report", "research_findings"]);
    expect(report.written_keys).toEqual(["draft", "fact_check_report", "research_findings"]);
  });

  it("fails closed when required keys are missing", () => {
    const report = scoreStateWriteCoverage(soul, [{ type: "state_write", key: "draft" }]);

    expect(report.passed).toBe(false);
    expect(report.missing_keys).toEqual(["fact_check_report", "research_findings"]);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_state_write");
  });

  it("flags undeclared writes by default", () => {
    const report = scoreStateWriteCoverage(soul, [
      { type: "state_write", key: "draft" },
      { type: "state_write", key: "private_notes" },
      { type: "state_write", key: "fact_check_report" },
      { type: "state_write", key: "research_findings" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.unknown_keys).toEqual(["private_notes"]);
    expect(report.issues.map((issue) => issue.code)).toContain("unknown_state_write");
  });

  it("supports explicit required keys and jsonl traces", () => {
    const trace = [
      JSON.stringify({ type: "state_write", state_key: "summary" }),
      "not-json",
      JSON.stringify({ type: "state_write", state_key: "receipt" })
    ].join("\n");

    const report = scoreStateWriteCoverage(soul, trace, { requiredKeys: ["summary", "receipt"], minScore: 0.7 });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0.75);
    expect(report.issues[0]?.code).toBe("malformed_jsonl");
  });

  it("extracts keys from soul frontmatter", () => {
    expect(extractRequiredStateKeys(soul)).toEqual(["draft", "fact_check_report", "research_findings"]);
  });
});
