import { describe, expect, it } from "vitest";

import { buildOutputEfficiencyReport, formatOutputEfficiencyReport } from "./output-efficiency.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-11T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("output efficiency report", () => {
  it("groups output-token cost by model and sorts paid zero-output calls first", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        cost_usd: 0.02,
        attributes: {
          model: "verbose-expensive",
          completion_tokens: 500,
          reasoning_tokens: 500
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-b",
        cost_usd: 0.01,
        attributes: {
          model: "silent-paid",
          completion_tokens: 0,
          reasoning_tokens: 0
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-c",
        cost_usd: 0.005,
        attributes: {
          model: "cheap-output",
          completion_tokens: 1_000
        }
      }
    ];

    const report = buildOutputEfficiencyReport(events);

    expect(report.event_count).toBe(3);
    expect(report.output_token_count).toBe(2_000);
    expect(report.zero_output_paid_call_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["silent-paid", "verbose-expensive", "cheap-output"]);
    expect(report.buckets[1]).toMatchObject({
      output_token_count: 1_000,
      completion_tokens: 500,
      reasoning_tokens: 500,
      cost_usd: 0.02,
      cost_per_1k_output_tokens: 0.02
    });
  });

  it("uses upstream fallback keys and ignores negative cost without hiding malformed tokens", () => {
    const report = buildOutputEfficiencyReport([
      {
        ...baseEvent,
        upstream: "local",
        cost_usd: -1,
        attributes: {
          provider: "ignored-provider",
          completion_tokens: "opaque",
          reasoning_tokens: 250
        }
      }
    ], { dimension: "upstream" });

    expect(report.cost_usd).toBe(0);
    expect(report.malformed_token_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "local",
      output_token_count: 250,
      cost_per_1k_output_tokens: 0
    });
  });

  it("preserves unknown buckets and null efficiency when paid calls produce no output", () => {
    const report = buildOutputEfficiencyReport([
      {
        ...baseEvent,
        trace_id: " ",
        cost_usd: 0.03,
        attributes: {}
      }
    ], { dimension: "trace_id" });

    expect(report.buckets[0]).toMatchObject({
      key: "unknown-trace",
      output_token_count: 0,
      cost_per_1k_output_tokens: null,
      zero_output_paid_call_count: 1
    });
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model, index) => ({
      ...baseEvent,
      trace_id: `trace-${model}`,
      cost_usd: 0.001 * (index + 1),
      attributes: {
        model,
        completion_tokens: 100
      }
    }));

    const report = buildOutputEfficiencyReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets).toHaveLength(2);
  });

  it("formats an operator-readable summary", () => {
    const report = buildOutputEfficiencyReport([
      {
        ...baseEvent,
        cost_usd: 0.004,
        attributes: {
          model: "gpt-5.5",
          completion_tokens: 200
        }
      }
    ]);

    const formatted = formatOutputEfficiencyReport(report, "demo");
    expect(formatted).toContain("SoulForge Output Efficiency — demo");
    expect(formatted).toContain("cost_per_1k_output=$0.020000");
  });

  it("fails closed on invalid knobs", () => {
    expect(() => buildOutputEfficiencyReport([], { limit: 0 })).toThrow("positive integer");
    expect(() => buildOutputEfficiencyReport([], { minCostUsd: -0.1 })).toThrow("minimum cost");
  });
});
