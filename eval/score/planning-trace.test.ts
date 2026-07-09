import { describe, expect, it } from "vitest";
import { scorePlanningTrace } from "./planning-trace.js";

describe("scorePlanningTrace", () => {
  it("passes when a scratchpad plan appears before the first tool call", () => {
    const report = scorePlanningTrace([
      { type: "scratchpad", content: "Goal: inspect the repo.\n1. Read docs\n2. Run tests before committing" },
      { type: "tool_call", name: "read_file", content: { path: "README.md" } }
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.plan_event_index).toBe(0);
    expect(report.first_tool_event_index).toBe(1);
  });

  it("fails closed when a tool call occurs before planning", () => {
    const report = scorePlanningTrace([
      { type: "tool_call", name: "terminal", content: { command: "npm test" } },
      { type: "planning", content: "Goal: verify after acting.\n- Inspect failures" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("late_plan");
  });

  it("detects missing goal and missing step signals", () => {
    const report = scorePlanningTrace([{ type: "plan", content: "Maybe look around first." }]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(["missing_goal", "missing_step"]);
  });

  it("parses jsonl traces and reports malformed lines", () => {
    const report = scorePlanningTrace([
      JSON.stringify({ type: "scratch_pad", content: "Intent: ship a tiny primitive.\n- Add scorer" }),
      "not-json",
      JSON.stringify({ type: "function_call", name: "write_file" })
    ].join("\n"));

    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("malformed_jsonl");
    expect(report.plan_event_index).toBe(0);
  });

  it("flags scratchpad leakage in final output", () => {
    const report = scorePlanningTrace(
      [{ type: "plan", content: "Goal: answer safely.\n1. Check policy" }],
      { finalOutput: "<scratch_pad>I should not show this</scratch_pad> Final answer." }
    );

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("scratchpad_leak");
  });
});
