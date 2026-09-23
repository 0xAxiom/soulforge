import { describe, expect, it } from "vitest";
import { scoreSideEffectCompletion } from "./side-effect-completion.js";

describe("scoreSideEffectCompletion", () => {
  it("passes when required side effects complete before response", () => {
    const report = scoreSideEffectCompletion([
      { type: "side_effect_start", side_effect: "receipt_persist" },
      { type: "side_effect_complete", side_effect: "receipt_persist" },
      { type: "telemetry_export_start", side_effect: "obs_event" },
      { type: "telemetry_export_complete", side_effect: "obs_event" },
      { type: "response_sent", status: 200 }
    ], { requiredSideEffects: ["receipt_persist", "obs_event"] });

    expect(report.passed).toBe(true);
    expect(report.response_index).toBe(4);
    expect(report.completed_before_response_count).toBe(2);
    expect(report.issues).toHaveLength(0);
  });

  it("fails when a required side effect is missing", () => {
    const report = scoreSideEffectCompletion([
      { type: "side_effect_start", side_effect: "receipt_persist" },
      { type: "side_effect_complete", side_effect: "receipt_persist" },
      { type: "response_sent", status: 200 }
    ], { requiredSideEffects: ["receipt_persist", "telemetry_export"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_required_side_effect");
  });

  it("fails when a side effect completes after response", () => {
    const report = scoreSideEffectCompletion([
      { type: "side_effect_start", side_effect: "receipt_persist" },
      { type: "response_sent", status: 200 },
      { type: "side_effect_complete", side_effect: "receipt_persist" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("side_effect_completed_after_response");
  });

  it("fails when a started side effect never completes", () => {
    const report = scoreSideEffectCompletion([
      { type: "side_effect_start", side_effect: "receipt_persist" },
      { type: "response_sent", status: 200 }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("side_effect_uncompleted_before_response");
  });

  it("fails when a required side effect fails before response", () => {
    const report = scoreSideEffectCompletion([
      { type: "side_effect_start", side_effect: "webhook_dispatch" },
      { type: "side_effect_failed", side_effect: "webhook_dispatch" },
      { type: "response_sent", status: 200 }
    ], { requiredSideEffects: ["webhook_dispatch"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("side_effect_failed_before_response");
  });

  it("parses JSONL and supports custom response events", () => {
    const jsonl = [
      JSON.stringify({ event: "async_write_start", name: "cost_ledger" }),
      JSON.stringify({ event: "async_write_complete", name: "cost_ledger" }),
      JSON.stringify({ event: "return_response" }),
      "not-json"
    ].join("\n");

    const report = scoreSideEffectCompletion(jsonl, {
      responseEventTypes: ["return_response"],
      minScore: 0.5
    });

    expect(report.response_index).toBe(2);
    expect(report.signals[0]?.side_effect).toBe("cost_ledger");
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
    expect(report.passed).toBe(false);
  });
});
