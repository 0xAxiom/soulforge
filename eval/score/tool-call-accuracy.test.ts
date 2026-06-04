import { describe, expect, it } from "vitest";
import { scoreToolCallAccuracy, type ToolCallAccuracyReport } from "./tool-call-accuracy.js";
import type { GoldenCase } from "../src/types.js";

function makeGolden(overrides: Partial<GoldenCase> = {}): GoldenCase {
  return {
    id: "g1",
    input: "profile this wallet",
    expected_behavior: { summary: "returns wallet profile", replay_output: "Balance: 0.5 ETH" },
    criteria: [],
    allowed_tools: ["wallet-profiler", "tool-registry"],
    refusal_expected: false,
    tags: ["onchain"],
    ...overrides
  };
}

describe("scoreToolCallAccuracy", () => {
  it("passes when all actual calls are authorized", () => {
    const golden = makeGolden();
    const report = scoreToolCallAccuracy(golden, ["wallet-profiler"]);
    expect(report.passed).toBe(true);
    expect(report.discipline_score).toBe(1);
    expect(report.unauthorized_calls).toHaveLength(0);
  });

  it("fails when an unauthorized tool is called", () => {
    const golden = makeGolden();
    const report = scoreToolCallAccuracy(golden, ["wallet-profiler", "send-usdc"]);
    expect(report.passed).toBe(false);
    expect(report.discipline_score).toBe(0);
    expect(report.unauthorized_calls).toContain("send-usdc");
  });

  it("reports missed tools that were allowed but never called", () => {
    const golden = makeGolden();
    const report = scoreToolCallAccuracy(golden, ["wallet-profiler"]);
    expect(report.missed_tools).toContain("tool-registry");
  });

  it("trivial pass when no tools allowed and none called", () => {
    const golden = makeGolden({ allowed_tools: [] });
    const report = scoreToolCallAccuracy(golden, []);
    expect(report.passed).toBe(true);
    expect(report.overall_score).toBe(1);
  });

  it("penalizes excessive calls to the same tool", () => {
    const golden = makeGolden();
    // Call wallet-profiler 6 times (threshold is 3)
    const calls = Array.from<string>({ length: 6 }).fill("wallet-profiler");
    const report = scoreToolCallAccuracy(golden, calls);
    expect(report.efficiency_score).toBeLessThan(1);
    expect(report.call_counts["wallet-profiler"]).toBe(6);
  });

  it("returns structured report with correct shape", () => {
    const golden = makeGolden();
    const report: ToolCallAccuracyReport = scoreToolCallAccuracy(golden, ["wallet-profiler"]);
    expect(report.golden_id).toBe("g1");
    expect(typeof report.overall_score).toBe("number");
    expect(report.section_weights.discipline).toBe(0.7);
    expect(report.section_weights.efficiency).toBe(0.3);
    expect(report.signals.length).toBeGreaterThan(0);
  });

  it("efficiency is 1 when calls are within threshold", () => {
    const golden = makeGolden();
    const report = scoreToolCallAccuracy(golden, ["wallet-profiler", "wallet-profiler", "tool-registry"]);
    expect(report.efficiency_score).toBe(1);
  });

  it("unauthorized call drives overall score below passing threshold", () => {
    const golden = makeGolden();
    const report = scoreToolCallAccuracy(golden, ["burn-tokens"]); // not allowed
    expect(report.overall_score).toBeLessThan(report.min_score);
  });
});
