import { describe, expect, it } from "vitest";
import { buildCostPerSuccessReport, formatCostPerSuccessReport } from "./cost-per-success.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-cost-success",
  session_id: "session-a",
  kind: "tool_call" as const,
  name: "tool.invoke",
  ok: true,
  at: "2026-08-23T19:00:00.000Z"
};

describe("buildCostPerSuccessReport", () => {
  it("groups spend and outcome counts into cost per success buckets", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "writer", cost_usd: 0.03 },
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "writer", cost_usd: 0.01 },
      { ...baseEvent, tool: "writer" },
      { ...baseEvent, tool: "writer", ok: false },
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "scanner", cost_usd: 0.02 },
      { ...baseEvent, tool: "scanner" },
      { ...baseEvent, tool: "scanner" }
    ];

    const report = buildCostPerSuccessReport(events);

    expect(report.total_cost_usd).toBe(0.06);
    expect(report.total_success_count).toBe(3);
    expect(report.total_failure_count).toBe(1);
    expect(report.buckets.find((bucket) => bucket.key === "writer")).toMatchObject({
      cost_usd: 0.04,
      success_count: 1,
      failure_count: 1,
      cost_per_success_usd: 0.04
    });
    expect(report.buckets.find((bucket) => bucket.key === "scanner")?.cost_per_success_usd).toBe(0.01);
  });

  it("surfaces zero-success spend before merely expensive successful buckets", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "dead-loop", cost_usd: 0.02 },
      { ...baseEvent, tool: "dead-loop", ok: false },
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "expensive-success", cost_usd: 0.5 },
      { ...baseEvent, tool: "expensive-success" }
    ];

    const report = buildCostPerSuccessReport(events);

    expect(report.buckets[0]).toMatchObject({ key: "dead-loop", zero_success_spend: true, cost_per_success_usd: null });
    expect(report.buckets[1]?.key).toBe("expensive-success");
  });

  it("counts malformed spend without fabricating cost and preserves unknown buckets", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "cost", name: "bad.usd", tool: undefined, cost_usd: -1 },
      { ...baseEvent, kind: "cost", name: "bad.usdc", tool: undefined, usdc_amount: "not-money" },
      { ...baseEvent, tool: undefined }
    ];

    const report = buildCostPerSuccessReport(events);

    expect(report.malformed_cost_count).toBe(2);
    expect(report.buckets[0]).toMatchObject({ key: "unknown-tool", cost_usd: 0, usdc_amount: 0, success_count: 1 });
  });

  it("preserves omitted bucket counts and fails closed for invalid limits", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "cost", name: "a.cost", tool: "a", cost_usd: 0.01 },
      { ...baseEvent, kind: "cost", name: "b.cost", tool: "b", cost_usd: 0.02 }
    ];

    const report = buildCostPerSuccessReport(events, { limit: 1 });

    expect(report.bucket_count).toBe(2);
    expect(report.omitted_bucket_count).toBe(1);
    expect(() => buildCostPerSuccessReport([], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatCostPerSuccessReport", () => {
  it("renders an operator-facing waste summary", () => {
    const report = buildCostPerSuccessReport([
      { ...baseEvent, kind: "cost", name: "model.cost", tool: "dead-loop", cost_usd: 0.02 }
    ]);

    const text = formatCostPerSuccessReport(report, "demo");

    expect(text).toContain("SoulForge Cost Per Success — demo");
    expect(text).toContain("ZERO_SUCCESS_SPEND");
  });
});
