import { describe, expect, it } from "vitest";
import { scoreStepPreparationTrace } from "./step-preparation.js";

describe("scoreStepPreparationTrace", () => {
  it("passes when every action step is preceded by prepare_step", () => {
    const report = scoreStepPreparationTrace([
      { type: "prepare_step", content: "compress context, keep search_docs enabled" },
      { type: "tool_call", name: "search_docs" },
      { type: "model_switch", content: "switch to cheap evaluator" },
      { type: "model_step", content: "evaluate draft" },
    ]);

    expect(report.passed).toBe(true);
    expect(report.action_count).toBe(2);
    expect(report.prepared_action_count).toBe(2);
    expect(report.preparation_count).toBe(2);
  });

  it("fails closed when an action runs without preparation", () => {
    const report = scoreStepPreparationTrace([
      { type: "prepare_step", content: "initial tool filter" },
      { type: "tool_call", name: "inspect" },
      { type: "tool_call", name: "publish" },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_prepare_before_step");
    expect(report.prepared_action_count).toBe(1);
  });

  it("reports late preparation events after the final action", () => {
    const report = scoreStepPreparationTrace([
      { type: "prepare_step", content: "initial" },
      { type: "tool_call", name: "answer" },
      { type: "prepare_step", content: "too late" },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("late_prepare");
  });

  it("reports malformed JSONL while preserving valid events", () => {
    const trace = [
      JSON.stringify({ type: "prepare_step", content: "filter tools" }),
      "not-json",
      JSON.stringify({ type: "tool_call", name: "inspect" }),
    ].join("\n");

    const report = scoreStepPreparationTrace(trace);

    expect(report.passed).toBe(false);
    expect(report.prepared_action_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });

  it("integrates optional partial coverage mode for coarse traces", () => {
    const report = scoreStepPreparationTrace(
      [
        { type: "prepareStep", content: "set tool budget" },
        { type: "tool_call", name: "first" },
        { type: "tool_call", name: "second" },
      ],
      { requireEveryStep: false, minScore: 0.6 }
    );

    expect(report.issues.map((issue) => issue.code)).not.toContain("missing_prepare_before_step");
    expect(report.prepared_action_count).toBe(1);
  });
});
