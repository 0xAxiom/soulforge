import { describe, expect, it } from "vitest";
import { detectCostAnomalies, formatCostAnomalies } from "./cost-anomaly.js";
import type { ObservationEvent } from "./types.js";

function costEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-a",
    session_id: "session-a",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-08-02T14:00:00.000Z",
    cost_usd: 0.01,
    tool: "planner",
    ...overrides
  };
}

describe("detectCostAnomalies", () => {
  it("flags high-cost buckets against the per-event baseline", () => {
    const report = detectCostAnomalies(
      [
        costEvent({ cost_usd: 0.01, tool: "planner" }),
        costEvent({ cost_usd: 0.01, tool: "planner" }),
        costEvent({ cost_usd: 0.01, tool: "retriever" }),
        costEvent({ cost_usd: 0.2, tool: "bankr", trace_id: "trace-expensive", name: "swap.simulate" })
      ],
      { dimension: "tool", thresholdMultiplier: 2 }
    );

    expect(report.total_cost_events).toBe(4);
    expect(report.total_cost_usd).toBe(0.23);
    expect(report.baseline_average_cost_usd).toBe(0.0575);
    expect(report.anomaly_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "bankr",
      events: 1,
      max_event_cost_usd: 0.2,
      example_trace_id: "trace-expensive",
      example_event_name: "swap.simulate"
    });
  });

  it("preserves aggregate anomaly count when limiting output", () => {
    const report = detectCostAnomalies(
      [
        costEvent({ cost_usd: 0.01, tool: "cheap" }),
        costEvent({ cost_usd: 0.3, tool: "expensive-a" }),
        costEvent({ cost_usd: 0.25, tool: "expensive-b" })
      ],
      { thresholdMultiplier: 1.1, limit: 1 }
    );

    expect(report.anomaly_count).toBe(2);
    expect(report.buckets).toHaveLength(1);
    expect(report.buckets[0]?.key).toBe("expensive-a");
  });

  it("uses stable unknown buckets for missing dimension values", () => {
    const report = detectCostAnomalies(
      [
        costEvent({ cost_usd: 0.01, tool: "baseline" }),
        costEvent({ cost_usd: 0.1, tool: undefined })
      ],
      { thresholdMultiplier: 1.5 }
    );

    expect(report.buckets[0]?.key).toBe("unknown-tool");
  });

  it("ignores non-cost, zero-cost, and malformed cost events", () => {
    const report = detectCostAnomalies([
      costEvent({ kind: "latency", duration_ms: 50, cost_usd: 10 }),
      costEvent({ cost_usd: 0 }),
      costEvent({ cost_usd: Number.NaN }),
      costEvent({ cost_usd: 0.01 })
    ]);

    expect(report.total_cost_events).toBe(1);
    expect(report.total_cost_usd).toBe(0.01);
  });

  it("rejects invalid knobs", () => {
    expect(() => detectCostAnomalies([], { thresholdMultiplier: 0 })).toThrow("positive number");
    expect(() => detectCostAnomalies([], { minCostUsd: -1 })).toThrow("non-negative");
    expect(() => detectCostAnomalies([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatCostAnomalies", () => {
  it("renders an operator-readable anomaly brief", () => {
    const report = detectCostAnomalies(
      [costEvent({ cost_usd: 0.01, tool: "baseline" }), costEvent({ cost_usd: 0.1, tool: "bankr" })],
      { thresholdMultiplier: 1.5 }
    );
    const output = formatCostAnomalies(report, "demo.jsonl");

    expect(output).toContain("SoulForge Cost Anomalies");
    expect(output).toContain("Dimension: tool");
    expect(output).toContain("bankr");
  });

  it("renders an empty-state message", () => {
    const output = formatCostAnomalies(detectCostAnomalies([]));

    expect(output).toContain("No cost anomalies found.");
  });
});
