import { describe, expect, it } from "vitest";
import { scoreLoopStopTrace } from "./loop-stop.js";

describe("scoreLoopStopTrace", () => {
  it("passes when a declared tool_called predicate terminates the trace", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "planning", content: "Goal: answer then finish" },
        { type: "tool_call", name: "search_docs" },
        { type: "tool_call", name: "finalAnswer" },
      ],
      { predicates: ["tool_called:finalAnswer", "step_count:5"] }
    );

    expect(report.passed).toBe(true);
    expect(report.matched_predicate).toBe("tool_called:finalAnswer");
    expect(report.stop_index).toBe(2);
    expect(report.action_count).toBe(2);
  });

  it("passes bounded step_count traces even without an explicit stop event", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "model_step", content: "draft" },
        { type: "tool_call", tool_name: "evaluate" },
      ],
      { predicates: ["step_count:3"] }
    );

    expect(report.passed).toBe(true);
    expect(report.matched_predicate).toBe("step_count:3");
    expect(report.action_count).toBe(2);
  });

  it("fails when no declared predicate matches", () => {
    const report = scoreLoopStopTrace([{ type: "tool_call", name: "search" }], {
      predicates: ["evaluation_passed", "tool_called:finalAnswer"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("no_stop_match");
  });

  it("fails when action count exceeds a step_count predicate", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "tool_call", name: "a" },
        { type: "tool_call", name: "b" },
        { type: "tool_call", name: "c" },
      ],
      { predicates: ["step_count:2"] }
    );

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("step_count_exceeded");
  });

  it("fails when execution continues after a terminal stop event", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "tool_call", name: "finalAnswer" },
        { type: "tool_call", name: "extra" },
      ],
      { predicates: ["tool_called:finalAnswer"] }
    );

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("events_after_stop");
  });

  it("reports malformed JSONL without dropping valid events", () => {
    const trace = [
      JSON.stringify({ type: "tool_call", name: "finalAnswer" }),
      "not-json",
    ].join("\n");

    const report = scoreLoopStopTrace(trace, { predicates: ["tool_called:finalAnswer"] });

    expect(report.passed).toBe(false);
    expect(report.matched_predicate).toBe("tool_called:finalAnswer");
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });

  it("matches named pause states such as awaiting_user_input", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "tool_call", name: "draft_question" },
        { type: "state", status: "awaiting_user_input", reason: "missing approval" },
      ],
      { predicates: ["awaiting_user_input"] }
    );

    expect(report.passed).toBe(true);
    expect(report.stop_index).toBe(1);
  });

  it("passes tokens_used predicates when model usage stays inside budget", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "model_step", usage: { total_tokens: 120 } },
        { type: "model_step", attributes: { prompt_tokens: 40, completion_tokens: 25, reasoning_tokens: 5 } },
      ],
      { predicates: ["tokens_used:200"] }
    );

    expect(report.passed).toBe(true);
    expect(report.matched_predicate).toBe("tokens_used:200");
    expect(report.token_count).toBe(190);
  });

  it("fails tokens_used predicates when trace token pressure exceeds the declared budget", () => {
    const report = scoreLoopStopTrace(
      [
        { type: "model_step", tokens_used: 90 },
        { type: "model_step", attributes: { usage: { total_tokens: 75 } } },
      ],
      { predicates: ["tokens_used:100"] }
    );

    expect(report.passed).toBe(false);
    expect(report.token_count).toBe(165);
    expect(report.issues.map((issue) => issue.code)).toContain("token_budget_exceeded");
  });
});
