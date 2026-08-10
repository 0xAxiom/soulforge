import { describe, expect, it } from "vitest";

import { buildModelCacheEfficiencyReport, formatModelCacheEfficiencyReport } from "./model-cache-efficiency.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-10T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model cache efficiency report", () => {
  it("groups cached input by model and sorts by uncached prompt pressure", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 1000,
          cached_input_tokens: 750
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-b",
        attributes: {
          model: "local-qwen",
          prompt_tokens: 900,
          cached_input_tokens: 0
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-c",
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 500,
          cached_input_tokens: 250
        }
      }
    ];

    const report = buildModelCacheEfficiencyReport(events);

    expect(report.event_count).toBe(3);
    expect(report.prompt_tokens).toBe(2400);
    expect(report.cached_input_tokens).toBe(1000);
    expect(report.uncached_input_tokens).toBe(1400);
    expect(report.cache_hit_rate).toBe(0.4167);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["local-qwen", "gpt-5.5"]);
    expect(report.buckets[1]).toMatchObject({
      event_count: 2,
      prompt_tokens: 1500,
      cached_input_tokens: 1000,
      uncached_input_tokens: 500,
      cache_hit_rate: 0.6667
    });
  });

  it("preserves malformed and over-cached telemetry without inventing misses", () => {
    const report = buildModelCacheEfficiencyReport([
      {
        ...baseEvent,
        upstream: "openai",
        attributes: {
          provider: "openai",
          model: "gpt-5.5",
          prompt_tokens: 100,
          cached_input_tokens: 130
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-malformed",
        upstream: "openai",
        attributes: {
          provider: "openai",
          prompt_tokens: "not-a-number",
          cached_input_tokens: -5
        }
      }
    ], { dimension: "upstream" });

    expect(report.event_count).toBe(2);
    expect(report.uncached_input_tokens).toBe(0);
    expect(report.cache_hit_rate).toBe(1);
    expect(report.malformed_token_count).toBe(2);
    expect(report.over_cached_event_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("openai");
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model, index) => ({
      ...baseEvent,
      trace_id: `trace-${model}`,
      attributes: {
        model,
        prompt_tokens: 100 - index,
        cached_input_tokens: 10
      }
    }));

    const report = buildModelCacheEfficiencyReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["a", "b"]);
  });

  it("formats an operator-readable cache efficiency summary", () => {
    const report = buildModelCacheEfficiencyReport([
      {
        ...baseEvent,
        attributes: {
          model: "local-llama",
          prompt_tokens: 200,
          cached_input_tokens: 100
        }
      }
    ]);

    const formatted = formatModelCacheEfficiencyReport(report, "demo");
    expect(formatted).toContain("SoulForge Model Cache Efficiency — demo");
    expect(formatted).toContain("local-llama");
    expect(formatted).toContain("hit_rate=50.0%");
  });

  it("fails closed on invalid limits", () => {
    expect(() => buildModelCacheEfficiencyReport([], { limit: 0 })).toThrow("positive integer");
  });
});
