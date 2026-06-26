import { describe, expect, it } from "vitest";
import { attributeCosts, formatCostAttribution } from "./cost-attribution.js";
import type { ObservationEvent } from "./types.js";

function costEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-06-26T14:00:00.000Z",
    cost_usd: 0.01,
    ...overrides
  };
}

describe("attributeCosts", () => {
  it("groups costs by tool and sorts by spend", () => {
    const report = attributeCosts(
      [
        costEvent({ tool: "wallet-profiler", cost_usd: 0.02, usdc_amount: "0.02" }),
        costEvent({ tool: "registry-scanner", cost_usd: 0.005, usdc_amount: "0.005" }),
        costEvent({ tool: "wallet-profiler", cost_usd: 0.03, usdc_amount: "0.03" })
      ],
      { dimension: "tool" }
    );

    expect(report.total_events).toBe(3);
    expect(report.total_cost_usd).toBe(0.055);
    expect(report.total_usdc_amount).toBe(0.055);
    expect(report.buckets[0]).toMatchObject({
      key: "wallet-profiler",
      events: 2,
      total_cost_usd: 0.05,
      total_usdc_amount: 0.05
    });
    expect(report.buckets[0]?.percent_of_total_cost).toBeCloseTo(90.909091, 5);
  });

  it("keeps first and last timestamps per bucket", () => {
    const report = attributeCosts(
      [
        costEvent({ name: "x402.payment", at: "2026-06-26T14:05:00.000Z", cost_usd: 0.01 }),
        costEvent({ name: "x402.payment", at: "2026-06-26T14:01:00.000Z", cost_usd: 0.01 })
      ],
      { dimension: "name" }
    );

    expect(report.buckets[0]?.first_seen_at).toBe("2026-06-26T14:01:00.000Z");
    expect(report.buckets[0]?.last_seen_at).toBe("2026-06-26T14:05:00.000Z");
  });

  it("uses stable unknown labels for missing optional dimensions", () => {
    const report = attributeCosts([costEvent({ tool: undefined })], { dimension: "tool" });
    expect(report.buckets[0]?.key).toBe("unknown-tool");
  });

  it("omits zero-cost events by default and can include them explicitly", () => {
    const events = [costEvent({ cost_usd: 0, usdc_amount: "0" })];
    expect(attributeCosts(events).total_events).toBe(0);
    expect(attributeCosts(events, { includeZeroCostEvents: true }).total_events).toBe(1);
  });

  it("limits returned buckets without changing totals", () => {
    const report = attributeCosts(
      [
        costEvent({ name: "a", cost_usd: 0.01 }),
        costEvent({ name: "b", cost_usd: 0.02 }),
        costEvent({ name: "c", cost_usd: 0.03 })
      ],
      { limit: 2 }
    );

    expect(report.total_events).toBe(3);
    expect(report.total_cost_usd).toBe(0.06);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["c", "b"]);
  });

  it("rejects non-positive limits", () => {
    expect(() => attributeCosts([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatCostAttribution", () => {
  it("renders a human-readable summary", () => {
    const report = attributeCosts([costEvent({ tool: "bankr", cost_usd: 0.01 })], { dimension: "tool" });
    const output = formatCostAttribution(report, "demo.jsonl");

    expect(output).toContain("SoulForge Cost Attribution");
    expect(output).toContain("Dimension: tool");
    expect(output).toContain("bankr");
  });

  it("renders an empty-state message", () => {
    const output = formatCostAttribution(attributeCosts([]));
    expect(output).toContain("No cost events found.");
  });
});
