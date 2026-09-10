import { describe, expect, it } from "vitest";
import { scoreRateLimitBoundary } from "./rate-limit-boundary.js";

describe("scoreRateLimitBoundary", () => {
  it("passes allowed and blocked requests with receipts and headers", () => {
    const report = scoreRateLimitBoundary([
      { type: "rate_limit_check", request_id: "r1", allowed: true, remaining: 1, receipt_id: "rl-r1" },
      { type: "handler_execute", request_id: "r1" },
      {
        type: "rate_limit_check",
        request_id: "r2",
        allowed: false,
        status: 429,
        headers: { "Retry-After": "60", "RateLimit-Remaining": "0" },
        receipt_id: "rl-r2"
      }
    ]);

    expect(report.passed).toBe(true);
    expect(report.blocked_request_count).toBe(1);
    expect(report.allowed_request_count).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("fails when handler executes before the rate-limit check", () => {
    const report = scoreRateLimitBoundary([
      { type: "handler_execute", request_id: "r1" },
      { type: "rate_limit_check", request_id: "r1", allowed: true, remaining: 0, receipt_id: "rl-r1" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("handler_before_rate_limit");
  });

  it("fails when a blocked request executes business logic", () => {
    const report = scoreRateLimitBoundary([
      { type: "rate_limit_check", request_id: "r1", allowed: false, status: 429, retry_after: "30", receipt_id: "rl-r1" },
      { type: "tool_call", request_id: "r1", tool_name: "paid-tool" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("handler_after_block");
  });

  it("requires 429, Retry-After, and receipt evidence for blocked requests", () => {
    const report = scoreRateLimitBoundary([
      { type: "rate_limit_check", request_id: "r1", allowed: false, status: 403 }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "blocked_without_429",
      "blocked_without_retry_after",
      "blocked_without_receipt"
    ]);
  });

  it("requires remaining quota evidence for allowed requests", () => {
    const report = scoreRateLimitBoundary([
      { type: "rate_limit_check", request_id: "r1", allowed: true, receipt_id: "rl-r1" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("allowed_without_remaining");
  });

  it("extracts endpoint-rate-limit receipts from JSONL", () => {
    const jsonl = [
      JSON.stringify({ event: "endpoint-rate-limit", trace_id: "t1", receipt: { provider: "endpoint-rate-limit", allowed: true, remaining: 2, receipt_id: "rcpt-1" } }),
      JSON.stringify({ type: "handler_execute", trace_id: "t1" }),
      "not-json"
    ].join("\n");

    const report = scoreRateLimitBoundary(jsonl, { minScore: 0.5 });

    expect(report.request_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
    expect(report.signals[0]?.receipt_id).toBe("rcpt-1");
  });

  it("supports custom handler event names", () => {
    const report = scoreRateLimitBoundary([
      { type: "rate_limit_check", request_id: "r1", allowed: true, remaining: 1, receipt_id: "rl-r1" },
      { type: "route_resolved", request_id: "r1" }
    ], { handlerEventTypes: ["route_resolved"] });

    expect(report.passed).toBe(true);
    expect(report.signals[0]?.handler_indices).toEqual([1]);
  });
});
