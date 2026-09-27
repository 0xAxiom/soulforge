import { describe, expect, it } from "vitest";
import { scoreExpectedToolCallCoverage } from "./expected-tool-call-coverage.js";

describe("scoreExpectedToolCallCoverage", () => {
  it("passes when every expected tool appears in the trace", () => {
    const report = scoreExpectedToolCallCoverage([
      { kind: "tool_call", name: "wallet-profiler" },
      { type: "function_call", tool_name: "registry-scanner" },
      { type: "latency", name: "wallet-profiler.ms" }
    ], { expectedTools: ["wallet-profiler", "registry-scanner"] });

    expect(report.passed).toBe(true);
    expect(report.covered_tool_count).toBe(2);
    expect(report.tool_call_count).toBe(2);
    expect(report.issues).toEqual([]);
  });

  it("fails closed when an expected tool is missing", () => {
    const report = scoreExpectedToolCallCoverage([
      { kind: "tool_call", name: "wallet-profiler" }
    ], { expectedTools: ["wallet-profiler", "registry-scanner"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_expected_tool");
    expect(report.signals.find((signal) => signal.tool === "registry-scanner")?.observed_calls).toBe(0);
  });

  it("enforces min and max call counts", () => {
    const report = scoreExpectedToolCallCoverage([
      { kind: "tool_call", name: "wallet-profiler" },
      { kind: "tool_call", name: "wallet-profiler" },
      { kind: "tool_call", name: "wallet-profiler" }
    ], { expectedTools: [{ tool: "wallet-profiler", minCalls: 1, maxCalls: 2 }] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("above_max_calls");
  });

  it("can reject unexpected tools", () => {
    const report = scoreExpectedToolCallCoverage([
      { kind: "tool_call", name: "wallet-profiler" },
      { kind: "tool_call", name: "send-usdc" }
    ], { expectedTools: ["wallet-profiler"], allowUnexpectedTools: false });

    expect(report.passed).toBe(false);
    expect(report.unexpected_tool_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("unexpected_tool_call");
  });

  it("parses JSONL traces", () => {
    const report = scoreExpectedToolCallCoverage(
      '{"kind":"tool_call","name":"wallet-profiler"}\n{"type":"function_call","tool_name":"registry-scanner"}',
      { expectedTools: ["wallet-profiler", "registry-scanner"] }
    );

    expect(report.passed).toBe(true);
    expect(report.event_count).toBe(2);
  });
});
