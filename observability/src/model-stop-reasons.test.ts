import { describe, expect, it } from "vitest";

import { buildModelStopReasonReport, formatModelStopReasonReport } from "./model-stop-reasons.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-12T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model stop-reason report", () => {
  it("groups finish reasons by model and sorts truncation risk first", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        cost_usd: 0.02,
        attributes: {
          model: "writer",
          finish_reason: "stop",
          completion_tokens: 220,
          max_output_tokens: 512
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-cut",
        cost_usd: 0.03,
        attributes: {
          model: "summarizer",
          finish_reason: "length",
          completion_tokens: 512,
          max_output_tokens: 512
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-filter",
        attributes: {
          model: "safety-model",
          stop_reason: "content-filter",
          completion_tokens: 0,
          max_output_tokens: 256
        }
      }
    ];

    const report = buildModelStopReasonReport(events);

    expect(report.event_count).toBe(3);
    expect(report.truncation_risk_count).toBe(1);
    expect(report.content_filter_count).toBe(1);
    expect(report.known_stop_count).toBe(3);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["summarizer", "safety-model", "writer"]);
    expect(report.buckets[0]).toMatchObject({
      key: "summarizer",
      truncation_risk_count: 1,
      reasons: [{ reason: "length", count: 1 }]
    });
  });

  it("detects max-output truncation risk even when provider reason says stop", () => {
    const report = buildModelStopReasonReport([
      {
        ...baseEvent,
        upstream: "gateway",
        attributes: {
          provider: "fallback",
          finish_reason: "stop",
          completion_tokens: 300,
          max_output_tokens: 300
        }
      }
    ], { dimension: "upstream" });

    expect(report.truncation_risk_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "gateway",
      truncation_risk_count: 1
    });
  });

  it("preserves unknown buckets and malformed field counts", () => {
    const report = buildModelStopReasonReport([
      {
        ...baseEvent,
        trace_id: " ",
        attributes: {
          finish_reason: 200,
          completion_tokens: 4.5,
          max_output_tokens: -10
        }
      }
    ], { dimension: "trace_id" });

    expect(report.unknown_stop_count).toBe(1);
    expect(report.malformed_field_count).toBe(3);
    expect(report.buckets[0]).toMatchObject({
      key: "unknown-trace",
      reasons: [{ reason: "unknown-stop", count: 1 }]
    });
  });

  it("counts tool-call stop reasons separately", () => {
    const report = buildModelStopReasonReport([
      {
        ...baseEvent,
        attributes: {
          model: "tool-router",
          finish_reason: "tool_calls",
          completion_tokens: 0
        }
      }
    ]);

    expect(report.tool_call_stop_count).toBe(1);
    expect(report.buckets[0]?.tool_call_stop_count).toBe(1);
  });

  it("limits output while preserving omitted bucket count", () => {
    const events: ObservationEvent[] = ["a", "b", "c"].map((model) => ({
      ...baseEvent,
      attributes: {
        model,
        finish_reason: "stop",
        completion_tokens: 10
      }
    }));

    const report = buildModelStopReasonReport(events, { limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets).toHaveLength(2);
  });

  it("formats an operator-readable summary", () => {
    const report = buildModelStopReasonReport([
      {
        ...baseEvent,
        attributes: {
          model: "gpt-5.5",
          finish_reason: "length",
          completion_tokens: 128,
          max_output_tokens: 128
        }
      }
    ]);

    const formatted = formatModelStopReasonReport(report, "demo");
    expect(formatted).toContain("SoulForge Model Stop Reasons — demo");
    expect(formatted).toContain("truncation_risk=1");
    expect(formatted).toContain("reasons=[length:1]");
  });

  it("fails closed on invalid limits", () => {
    expect(() => buildModelStopReasonReport([], { limit: 0 })).toThrow("positive integer");
  });
});
