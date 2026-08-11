import { describe, expect, it } from "vitest";

import { buildTokenPressureReport, formatTokenPressureReport } from "./token-pressure.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-10T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("token pressure report", () => {
  it("groups context-window pressure by model and sorts highest pressure first", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 7_000,
          max_output_tokens: 1_500,
          context_window_tokens: 10_000
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-b",
        attributes: {
          model: "local-small",
          prompt_tokens: 2_000,
          max_output_tokens: 500,
          context_window_tokens: 8_000
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-c",
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 500,
          context_window_tokens: 10_000
        }
      }
    ];

    const report = buildTokenPressureReport(events, { warnAtRatio: 0.8 });

    expect(report.event_count).toBe(3);
    expect(report.pressure_event_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["gpt-5.5", "local-small"]);
    expect(report.buckets[0]).toMatchObject({
      event_count: 2,
      pressure_event_count: 1,
      prompt_tokens: 7_500,
      reserved_output_tokens: 1_500,
      max_context_window_tokens: 10_000,
      max_pressure_ratio: 0.85
    });
  });

  it("uses default context windows when provider telemetry omits the window", () => {
    const report = buildTokenPressureReport([
      {
        ...baseEvent,
        upstream: "openai",
        attributes: {
          provider: "openai",
          prompt_tokens: 6_000,
          max_output_tokens: 2_000
        }
      }
    ], { dimension: "upstream", defaultContextWindowTokens: 10_000 });

    expect(report.pressure_event_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("openai");
    expect(report.buckets[0]?.max_pressure_ratio).toBe(0.8);
  });

  it("counts malformed token fields without fabricating pressure", () => {
    const report = buildTokenPressureReport([
      {
        ...baseEvent,
        trace_id: "trace-malformed",
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: "opaque",
          max_output_tokens: -2,
          context_window_tokens: 0
        }
      }
    ]);

    expect(report.malformed_token_count).toBe(3);
    expect(report.buckets[0]?.max_pressure_ratio).toBe(0);
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model, index) => ({
      ...baseEvent,
      trace_id: `trace-${model}`,
      attributes: {
        model,
        prompt_tokens: 90 - index,
        context_window_tokens: 100
      }
    }));

    const report = buildTokenPressureReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["a", "b"]);
  });

  it("formats an operator-readable pressure summary", () => {
    const report = buildTokenPressureReport([
      {
        ...baseEvent,
        attributes: {
          model: "gpt-5.5",
          prompt_tokens: 8,
          context_window_tokens: 10
        }
      }
    ]);

    const formatted = formatTokenPressureReport(report, "demo");
    expect(formatted).toContain("SoulForge Token Pressure — demo");
    expect(formatted).toContain("gpt-5.5");
  });

  it("fails closed on invalid knobs", () => {
    expect(() => buildTokenPressureReport([], { limit: 0 })).toThrow("positive integer");
    expect(() => buildTokenPressureReport([], { warnAtRatio: 1.2 })).toThrow("warning ratio");
    expect(() => buildTokenPressureReport([], { defaultContextWindowTokens: -1 })).toThrow("context window");
  });
});
