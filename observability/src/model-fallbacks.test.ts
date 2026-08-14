import { describe, expect, it } from "vitest";

import { buildModelFallbackReport, formatModelFallbackReport } from "./model-fallbacks.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.fallback",
  at: "2026-08-13T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model fallback report", () => {
  it("groups fallbacks by source model and sorts failures first", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        ok: true,
        cost_usd: 0.02,
        attributes: {
          fallback_from: "writer-large",
          fallback_to: "writer-small",
          fallback_reason: "rate limit"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-fail",
        ok: false,
        cost_usd: 0.04,
        attributes: {
          fallback_from: "router-large",
          fallback_to: "router-small",
          fallback_reason: "timeout"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-again",
        ok: true,
        cost_usd: 0.01,
        attributes: {
          fallback_from: "writer-large",
          fallback_to: "writer-small",
          fallback_reason: "rate limit"
        }
      }
    ];

    const report = buildModelFallbackReport(events);

    expect(report.fallback_count).toBe(3);
    expect(report.succeeded_count).toBe(2);
    expect(report.failed_count).toBe(1);
    expect(report.cost_usd).toBeCloseTo(0.07);
    expect(report.success_rate).toBeCloseTo(2 / 3);
    expect(report.failure_rate).toBeCloseTo(1 / 3);
    expect(report.avg_cost_usd).toBeCloseTo(0.07 / 3);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["router-large", "writer-large"]);
    expect(report.buckets[1]).toMatchObject({
      key: "writer-large",
      fallback_count: 2,
      success_rate: 1,
      failure_rate: 0,
      reasons: [{ reason: "rate-limit", count: 2 }]
    });
    expect(report.buckets[1]?.avg_cost_usd).toBeCloseTo(0.015);
  });

  it("groups by target model and upstream provider", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        ok: true,
        upstream: "gateway-a",
        attributes: {
          primary_model: "gpt-primary",
          selected_model: "gpt-backup",
          reason: "overloaded"
        }
      }
    ], { dimension: "to_model" });

    expect(report.buckets[0]).toMatchObject({
      key: "gpt-backup",
      succeeded_count: 1,
      reasons: [{ reason: "overloaded", count: 1 }]
    });

    const upstream = buildModelFallbackReport([
      {
        ...baseEvent,
        ok: true,
        attributes: {
          provider: "fallback-router",
          fallback_from: "model-a",
          fallback_to: "model-b"
        }
      }
    ], { dimension: "upstream" });

    expect(upstream.buckets[0]?.key).toBe("fallback-router");
  });

  it("preserves unknown buckets and malformed field counts", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        trace_id: " ",
        ok: false,
        cost_usd: -1,
        attributes: {
          fallback_from: 404,
          fallback_to: " ",
          fallback_reason: false
        }
      }
    ], { dimension: "trace_id" });

    expect(report.fallback_count).toBe(1);
    expect(report.unknown_reason_count).toBe(1);
    expect(report.malformed_field_count).toBe(2);
    expect(report.cost_usd).toBe(0);
    expect(report.buckets[0]).toMatchObject({
      key: "unknown-trace",
      failed_count: 1,
      reasons: [{ reason: "unknown-reason", count: 1 }]
    });
  });

  it("groups by fallback route so operators can see primary-to-backup pairs", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        ok: false,
        attributes: {
          fallback_from: "writer-large",
          fallback_to: "writer-small",
          fallback_reason: "timeout"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-second",
        ok: true,
        attributes: {
          primary_model: "writer-large",
          selected_model: "writer-small",
          reason: "rate_limit"
        }
      }
    ], { dimension: "route" });

    expect(report.buckets[0]).toMatchObject({
      key: "writer-large->writer-small",
      dimension: "route",
      fallback_count: 2,
      failed_count: 1
    });
  });

  it("preserves unknown fallback route buckets", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        ok: true,
        attributes: {
          fallback_to: "backup-only"
        }
      }
    ], { dimension: "route" });

    expect(report.buckets[0]?.key).toBe("unknown-from-model->backup-only");
  });

  it("ignores ordinary model calls without fallback attributes", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        name: "model.call",
        ok: true,
        attributes: {
          model: "ordinary"
        }
      }
    ]);

    expect(report.fallback_count).toBe(0);
    expect(report.buckets).toHaveLength(0);
  });

  it("limits visible buckets while preserving omitted count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model) => ({
      ...baseEvent,
      ok: true,
      attributes: {
        fallback_from: model,
        fallback_to: "backup",
        fallback_reason: "quota"
      }
    }));

    const report = buildModelFallbackReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets).toHaveLength(2);
  });

  it("formats an operator-readable summary", () => {
    const report = buildModelFallbackReport([
      {
        ...baseEvent,
        ok: false,
        cost_usd: 0.025,
        attributes: {
          fallback_from: "reasoner-large",
          fallback_to: "reasoner-small",
          fallback_reason: "timeout"
        }
      }
    ]);

    const formatted = formatModelFallbackReport(report, "demo");
    expect(formatted).toContain("SoulForge Model Fallbacks — demo");
    expect(formatted).toContain("failed=1");
    expect(formatted).toContain("success_rate=0.0%");
    expect(formatted).toContain("failure_rate=100.0%");
    expect(formatted).toContain("avg_cost_usd=0.025000");
    expect(formatted).toContain("reasons=[timeout:1]");
  });

  it("fails closed on invalid limits", () => {
    expect(() => buildModelFallbackReport([], { limit: 0 })).toThrow("positive integer");
  });
});
