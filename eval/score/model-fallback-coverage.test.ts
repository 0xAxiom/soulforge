import { describe, expect, it } from "vitest";
import { scoreModelFallbackCoverage } from "./model-fallback-coverage.js";

describe("scoreModelFallbackCoverage", () => {
  it("passes when expected fallback routes have receipts and recovery evidence", () => {
    const report = scoreModelFallbackCoverage([
      {
        kind: "model_fallback",
        trace_id: "trace-a",
        source_model: "primary-large",
        target_model: "backup-small",
        reason: "upstream timeout",
        receipt_id: "fallback-001",
        recovered: true
      }
    ], {
      expectedRoutes: ["primary-large->backup-small"]
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.fallback_event_count).toBe(1);
    expect(report.recovered_event_count).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("reports missing replay fields and unrecovered fallbacks", () => {
    const report = scoreModelFallbackCoverage([
      {
        type: "provider.failover",
        from_model: "primary",
        to_model: "backup"
      }
    ], {
      expectedRoutes: [{ source: "primary", target: "backup", minEvents: 1 }]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_reason");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_receipt");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_recovery");
  });

  it("can fail closed on unexpected routes", () => {
    const report = scoreModelFallbackCoverage([
      {
        event: "fallback",
        sourceModel: "primary",
        fallbackModel: "unapproved",
        reason: "rate limited",
        receiptId: "r1",
        status: "recovered"
      }
    ], {
      expectedRoutes: ["primary->approved"],
      allowUnexpectedRoutes: false
    });

    expect(report.passed).toBe(false);
    expect(report.unexpected_route_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("unexpected_route");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_expected_route");
  });

  it("accepts JSONL traces and flags malformed lines", () => {
    const jsonl = [
      JSON.stringify({ kind: "model_fallback", source_model: "a", target_model: "b", reason: "500", receipt_id: "r", ok: true }),
      "not json"
    ].join("\n");

    const report = scoreModelFallbackCoverage(jsonl, { expectedRoutes: ["a->b"] });

    expect(report.passed).toBe(false);
    expect(report.signals[0]?.passed).toBe(true);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("rejects invalid expected route declarations", () => {
    expect(() => scoreModelFallbackCoverage([], { expectedRoutes: ["primary"] })).toThrow(/source and target/);
    expect(() => scoreModelFallbackCoverage([], { expectedRoutes: ["a->b", "a->b"] })).toThrow(/duplicated/);
    expect(() => scoreModelFallbackCoverage([], { expectedRoutes: [{ source: "a", target: "b", minEvents: 0 }] })).toThrow(/positive integer/);
  });
});
