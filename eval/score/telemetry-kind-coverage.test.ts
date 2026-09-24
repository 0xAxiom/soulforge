import { describe, expect, it } from "vitest";
import { scoreTelemetryKindCoverage } from "./telemetry-kind-coverage.js";

describe("scoreTelemetryKindCoverage", () => {
  it("passes when every scoped trace has the expected telemetry kinds", () => {
    const report = scoreTelemetryKindCoverage([
      { trace_id: "trace-a", kind: "tool_call", name: "call.search" },
      { trace_id: "trace-a", kind: "latency", name: "latency.search" },
      { trace_id: "trace-a", kind: "receipt", name: "receipt.persisted" }
    ], {
      expectedKinds: ["tool_call", "latency", "receipt"]
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.covered_scope_count).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("reports missing required kinds and empty required scopes", () => {
    const report = scoreTelemetryKindCoverage([
      { session_id: "session-a", kind: "tool_call" },
      { session_id: "session-a", kind: "tool_call" },
      { session_id: "session-b", kind: "receipt" }
    ], {
      dimension: "session_id",
      expectedKinds: [{ kind: "tool_call", minEvents: 2 }, "receipt"],
      requiredScopes: ["session-empty"]
    });

    expect(report.passed).toBe(false);
    expect(report.scope_count).toBe(3);
    expect(report.missing_scope_count).toBe(3);
    expect(report.issues.map((issue) => `${issue.scope}:${issue.kind}`)).toContain("session-a:receipt");
    expect(report.issues.map((issue) => `${issue.scope}:${issue.kind}`)).toContain("session-empty:tool_call");
  });

  it("accepts JSONL traces and fails closed on malformed lines", () => {
    const jsonl = [
      JSON.stringify({ traceId: "trace-a", type: "tool-call" }),
      "not json"
    ].join("\n");

    const report = scoreTelemetryKindCoverage(jsonl, { expectedKinds: ["tool_call"] });

    expect(report.passed).toBe(false);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("rejects invalid expected kind declarations", () => {
    expect(() => scoreTelemetryKindCoverage([], { expectedKinds: [] })).toThrow(/non-empty/);
    expect(() => scoreTelemetryKindCoverage([], { expectedKinds: ["cost", "cost"] })).toThrow(/duplicated/);
    expect(() => scoreTelemetryKindCoverage([], { expectedKinds: [{ kind: "latency", minEvents: 0 }] })).toThrow(/positive integer/);
    expect(() => scoreTelemetryKindCoverage([], { expectedKinds: ["unknown_kind"] })).toThrow(/known observability kind/);
  });
});
