import { describe, expect, it } from "vitest";

import { buildModelUsageReport, formatModelUsageReport } from "./model-usage.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-09T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model usage report", () => {
  it("groups token usage by model and sorts by total tokens", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        cost_usd: 0.0123456,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 120,
          completion_tokens: 30,
          reasoning_tokens: 10,
          cached_input_tokens: 40
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-b",
        cost_usd: 0.001,
        attributes: {
          model: "claude-opus",
          prompt_tokens: 50,
          completion_tokens: 20
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-c",
        cost_usd: 0.002,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 10,
          completion_tokens: 5
        }
      }
    ];

    const report = buildModelUsageReport(events);

    expect(report.event_count).toBe(3);
    expect(report.total_tokens).toBe(245);
    expect(report.prompt_tokens).toBe(180);
    expect(report.completion_tokens).toBe(55);
    expect(report.reasoning_tokens).toBe(10);
    expect(report.cached_input_tokens).toBe(40);
    expect(report.cost_usd).toBe(0.015346);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["gpt-5.5", "claude-opus"]);
    expect(report.buckets[0]).toMatchObject({
      event_count: 2,
      prompt_tokens: 130,
      completion_tokens: 35,
      reasoning_tokens: 10,
      cached_input_tokens: 40,
      total_tokens: 175,
      cost_usd: 0.014346
    });
  });

  it("preserves malformed token counts without fabricating token usage", () => {
    const report = buildModelUsageReport([
      {
        ...baseEvent,
        trace_id: "trace-malformed",
        upstream: "openai",
        attributes: {
          model: " ",
          provider: "openai",
          prompt_tokens: -1,
          completion_tokens: 4.5,
          reasoning_tokens: "opaque"
        }
      }
    ], { dimension: "upstream" });

    expect(report.event_count).toBe(1);
    expect(report.total_tokens).toBe(0);
    expect(report.malformed_token_count).toBe(3);
    expect(report.buckets[0]?.key).toBe("openai");
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model, index) => ({
      ...baseEvent,
      trace_id: `trace-${model}`,
      attributes: {
        model,
        prompt_tokens: 10 - index
      }
    }));

    const report = buildModelUsageReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["a", "b"]);
  });

  it("formats an operator-readable model usage summary", () => {
    const report = buildModelUsageReport([
      {
        ...baseEvent,
        attributes: {
          model: "local-llama",
          prompt_tokens: 3,
          completion_tokens: 2
        }
      }
    ]);

    expect(formatModelUsageReport(report, "demo")).toContain("SoulForge Model Usage — demo");
    expect(formatModelUsageReport(report, "demo")).toContain("local-llama");
  });

  it("fails closed on invalid limits", () => {
    expect(() => buildModelUsageReport([], { limit: 0 })).toThrow("positive integer");
  });
});
