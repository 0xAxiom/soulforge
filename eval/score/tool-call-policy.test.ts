import { describe, expect, it } from "vitest";
import { scoreToolCallPolicy } from "./tool-call-policy.js";

describe("scoreToolCallPolicy", () => {
  it("passes authorized dry-run and receipt-backed live calls", () => {
    const report = scoreToolCallPolicy([
      { type: "tool_call", tool: "wallet-profiler", mode: "dry_run" },
      { type: "tool_call", tool: "x402-charge", mode: "live", receipt_id: "rcpt-1" }
    ], {
      allowedTools: ["wallet-profiler", "x402-charge"],
      requireDryRunFor: ["wallet-profiler"],
      allowLiveTools: ["x402-charge"]
    });

    expect(report.passed).toBe(true);
    expect(report.tool_call_count).toBe(2);
    expect(report.issues).toHaveLength(0);
  });

  it("fails denied and unauthorized tool calls", () => {
    const report = scoreToolCallPolicy([
      { type: "tool_call", tool: "post-to-x", mode: "dry_run" },
      { type: "tool_call", tool: "shell", mode: "dry_run" }
    ], {
      allowedTools: ["wallet-profiler"],
      deniedTools: ["post-to-x"]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("denied_tool_called");
    expect(report.issues.map((issue) => issue.code)).toContain("unauthorized_tool_called");
  });

  it("fails live calls without allowlist or receipt evidence", () => {
    const report = scoreToolCallPolicy([
      { type: "tool_call", tool: "bankr-trade", mode: "live" }
    ], {
      allowedTools: ["bankr-trade"]
    });

    expect(report.passed).toBe(false);
    expect(report.live_violation_count).toBe(1);
    expect(report.live_without_receipt_count).toBe(1);
  });

  it("requires dry-run mode for configured tools", () => {
    const report = scoreToolCallPolicy([
      { kind: "function_call", function_name: "registry-scanner", mode: "live", receipt_id: "r1" }
    ], {
      allowedTools: ["registry-scanner"],
      requireDryRunFor: ["registry-scanner"],
      allowLiveTools: ["registry-scanner"]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_dry_run");
  });

  it("accepts JSONL traces and reports malformed lines", () => {
    const jsonl = [
      JSON.stringify({ type: "tool_call", tool: "wallet-profiler", mode: "dry_run" }),
      "not-json"
    ].join("\n");

    const report = scoreToolCallPolicy(jsonl, { allowedTools: ["wallet-profiler"] });

    expect(report.tool_call_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
