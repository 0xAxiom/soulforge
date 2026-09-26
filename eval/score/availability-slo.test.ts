import { describe, expect, it } from "vitest";
import { scoreAvailabilitySlo } from "./availability-slo.js";

describe("scoreAvailabilitySlo", () => {
  it("passes when request telemetry meets success and latency SLOs", () => {
    const report = scoreAvailabilitySlo([
      { kind: "endpoint_request", trace_id: "tr-1", ok: true, duration_ms: 90 },
      { kind: "endpoint_request", trace_id: "tr-1", status_code: 204, duration_ms: 120 },
      { kind: "tool_call", trace_id: "tr-2", status: "success", latency_ms: 80 }
    ], { minSuccessRate: 1, maxLatencyMs: 150, requiredScopes: ["tr-1", "tr-2"] });

    expect(report.passed).toBe(true);
    expect(report.success_count).toBe(3);
    expect(report.failure_count).toBe(0);
    expect(report.buckets).toHaveLength(2);
    expect(report.issues).toEqual([]);
  });

  it("fails closed on success-rate breaches", () => {
    const report = scoreAvailabilitySlo([
      { kind: "endpoint_request", trace_id: "tr-1", ok: true, duration_ms: 90 },
      { kind: "endpoint_request", trace_id: "tr-1", ok: false, duration_ms: 100 }
    ], { minSuccessRate: 0.75, maxLatencyMs: 150 });

    expect(report.passed).toBe(false);
    expect(report.failure_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("success_rate_below_slo");
  });

  it("requires duration evidence when a latency SLO is declared", () => {
    const report = scoreAvailabilitySlo([
      { kind: "endpoint_request", trace_id: "tr-1", ok: true }
    ], { minSuccessRate: 1, maxLatencyMs: 150 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_request_event");
  });

  it("flags latency SLO breaches", () => {
    const report = scoreAvailabilitySlo([
      { kind: "endpoint_request", trace_id: "tr-1", ok: true, duration_ms: 250 }
    ], { minSuccessRate: 1, maxLatencyMs: 150 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("latency_slo_breached");
    expect(report.buckets[0]?.slo_violations).toBe(1);
  });

  it("parses JSONL traces and required scopes", () => {
    const report = scoreAvailabilitySlo(
      '{"kind":"endpoint_request","trace_id":"tr-1","ok":true,"duration_ms":10}\n{"kind":"endpoint_request","trace_id":"tr-2","status":"success","duration_ms":12}',
      { minSuccessRate: 1, maxLatencyMs: 50, requiredScopes: ["tr-1", "tr-2" ] }
    );

    expect(report.passed).toBe(true);
    expect(report.request_event_count).toBe(2);
    expect(report.latency_sample_count).toBe(2);
  });
});
