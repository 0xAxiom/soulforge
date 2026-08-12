import { describe, expect, it } from "vitest";

import { buildModelIORatioReport, formatModelIORatioReport } from "./model-io-ratio.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-12T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model I/O ratio report", () => {
  it("groups prompt and output tokens by model and sorts paid input-only calls first", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        trace_id: "trace-verbose",
        cost_usd: 0.02,
        attributes: {
          model: "balanced-model",
          prompt_tokens: 1_000,
          cached_input_tokens: 200,
          completion_tokens: 300,
          reasoning_tokens: 100
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-silent",
        cost_usd: 0.015,
        attributes: {
          model: "silent-model",
          prompt_tokens: 2_000,
          cached_input_tokens: 500,
          completion_tokens: 0,
          reasoning_tokens: 0
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-low",
        cost_usd: 0.005,
        attributes: {
          model: "low-output-model",
          prompt_tokens: 1_000,
          completion_tokens: 10
        }
      }
    ];

    const report = buildModelIORatioReport(events, { lowOutputToInputRatio: 0.05 });

    expect(report.event_count).toBe(3);
    expect(report.prompt_tokens).toBe(4_000);
    expect(report.output_tokens).toBe(410);
    expect(report.output_to_input_ratio).toBe(0.1025);
    expect(report.low_output_event_count).toBe(2);
    expect(report.paid_input_only_event_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["silent-model", "low-output-model", "balanced-model"]);
    expect(report.buckets[0]).toMatchObject({
      key: "silent-model",
      uncached_input_tokens: 1_500,
      output_to_input_ratio: 0,
      paid_input_only_event_count: 1
    });
  });

  it("clamps over-cached uncached input to zero while reporting the over-cached event", () => {
    const report = buildModelIORatioReport([
      {
        ...baseEvent,
        upstream: "router",
        attributes: {
          provider: "fallback-provider",
          prompt_tokens: 100,
          cached_input_tokens: 150,
          completion_tokens: 10
        }
      }
    ], { dimension: "upstream" });

    expect(report.over_cached_event_count).toBe(1);
    expect(report.uncached_input_tokens).toBe(0);
    expect(report.uncached_output_to_input_ratio).toBeNull();
    expect(report.buckets[0]).toMatchObject({
      key: "router",
      over_cached_event_count: 1,
      uncached_input_tokens: 0
    });
  });

  it("preserves unknown buckets and malformed token counts", () => {
    const report = buildModelIORatioReport([
      {
        ...baseEvent,
        trace_id: " ",
        cost_usd: -1,
        attributes: {
          prompt_tokens: "redacted",
          cached_input_tokens: 20,
          completion_tokens: 5.5,
          reasoning_tokens: 4
        }
      }
    ], { dimension: "trace_id" });

    expect(report.cost_usd).toBe(0);
    expect(report.malformed_token_count).toBe(2);
    expect(report.buckets[0]).toMatchObject({
      key: "unknown-trace",
      output_tokens: 4,
      malformed_token_count: 2
    });
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model, index) => ({
      ...baseEvent,
      trace_id: `trace-${model}`,
      cost_usd: 0.001 * (index + 1),
      attributes: {
        model,
        prompt_tokens: 100,
        completion_tokens: index
      }
    }));

    const report = buildModelIORatioReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets).toHaveLength(2);
  });

  it("formats an operator-readable summary", () => {
    const report = buildModelIORatioReport([
      {
        ...baseEvent,
        cost_usd: 0.004,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 1_000,
          completion_tokens: 50
        }
      }
    ]);

    const formatted = formatModelIORatioReport(report, "demo");
    expect(formatted).toContain("SoulForge Model I/O Ratio — demo");
    expect(formatted).toContain("io_ratio=0.0500");
  });

  it("fails closed on invalid knobs", () => {
    expect(() => buildModelIORatioReport([], { limit: 0 })).toThrow("positive integer");
    expect(() => buildModelIORatioReport([], { lowOutputToInputRatio: -0.1 })).toThrow("threshold");
    expect(() => buildModelIORatioReport([], { minCostUsd: -0.1 })).toThrow("minimum cost");
  });
});
