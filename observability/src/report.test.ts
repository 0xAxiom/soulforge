import { describe, it, expect } from "vitest";
import { buildReport, formatReport } from "./report.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "t1",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "2026-06-05T14:00:00.000Z",
    ...overrides,
  };
}

describe("buildReport", () => {
  it("returns a valid report for an empty event list", () => {
    const report = buildReport([]);
    expect(report.event_counts.total).toBe(0);
    expect(report.cost.total_usd).toBe(0);
    expect(report.latency.count).toBe(0);
    expect(report.latency.p50_ms).toBe(0);
    expect(report.errors).toHaveLength(0);
    expect(report.soul_versions).toHaveLength(0);
    expect(report.generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("counts events by kind", () => {
    const events = [
      makeEvent({ kind: "latency" }),
      makeEvent({ kind: "latency" }),
      makeEvent({ kind: "cost" }),
      makeEvent({ kind: "error", ok: false }),
    ];
    const report = buildReport(events);
    expect(report.event_counts.total).toBe(4);
    expect(report.event_counts.by_kind["latency"]).toBe(2);
    expect(report.event_counts.by_kind["cost"]).toBe(1);
    expect(report.event_counts.by_kind["error"]).toBe(1);
  });

  it("sums cost_usd across cost events", () => {
    const events = [
      makeEvent({ kind: "cost", name: "x402.payment", cost_usd: 0.01 }),
      makeEvent({ kind: "cost", name: "x402.payment", cost_usd: 0.025 }),
      makeEvent({ kind: "cost", name: "model.tokens", cost_usd: 0.005 }),
    ];
    const report = buildReport(events);
    expect(report.cost.total_usd).toBeCloseTo(0.04, 5);
    expect(report.cost.event_count).toBe(3);
  });

  it("computes latency percentiles from duration_ms events", () => {
    const durations = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const events = durations.map((d) =>
      makeEvent({ kind: "latency", name: "agent.turn", duration_ms: d })
    );
    const report = buildReport(events);
    expect(report.latency.count).toBe(10);
    expect(report.latency.p50_ms).toBeGreaterThanOrEqual(50);
    expect(report.latency.p95_ms).toBeGreaterThanOrEqual(90);
    expect(report.latency.max_ms).toBe(100);
  });

  it("ignores non-latency events when computing latency stats", () => {
    const events = [
      makeEvent({ kind: "cost", cost_usd: 0.01 }),
      makeEvent({ kind: "latency", duration_ms: 42 }),
    ];
    const report = buildReport(events);
    expect(report.latency.count).toBe(1);
    expect(report.latency.p50_ms).toBe(42);
  });

  it("groups error events by tool+soul+upstream+class", () => {
    const errorBase = {
      kind: "error" as const,
      name: "tool.call",
      ok: false,
      tool: "wallet-profiler",
      soul_version: "analyst@1.0.0",
      upstream: "alchemy",
      error: { error_class: "NetworkError", message: "timeout", upstream: "alchemy" },
    };
    const events = [
      makeEvent(errorBase),
      makeEvent(errorBase),
      makeEvent({ ...errorBase, error: { error_class: "RateLimitError", message: "429", upstream: "alchemy" } }),
    ];
    const report = buildReport(events);
    expect(report.errors).toHaveLength(2);
    const networkErr = report.errors.find((e) => e.error_class === "NetworkError");
    expect(networkErr?.count).toBe(2);
  });

  it("collects unique, sorted soul versions", () => {
    const events = [
      makeEvent({ soul_version: "writer@0.3.0" }),
      makeEvent({ soul_version: "analyst@1.0.0" }),
      makeEvent({ soul_version: "analyst@1.0.0" }),
      makeEvent({}), // no soul_version
    ];
    const report = buildReport(events);
    expect(report.soul_versions).toHaveLength(2);
    expect(report.soul_versions[0]).toBe("analyst@1.0.0");
    expect(report.soul_versions[1]).toBe("writer@0.3.0");
  });
});

describe("formatReport", () => {
  it("produces a non-empty human-readable string", () => {
    const events = [
      makeEvent({ kind: "cost", cost_usd: 0.01 }),
      makeEvent({ kind: "latency", duration_ms: 100 }),
    ];
    const report = buildReport(events);
    const output = formatReport(report, "/tmp/test.jsonl");
    expect(output).toContain("SoulForge Session Report");
    expect(output).toContain("/tmp/test.jsonl");
    expect(output).toContain("Events: 2");
    expect(output).toContain("USD:");
  });

  it("omits latency section when no latency events", () => {
    const events = [makeEvent({ kind: "cost", cost_usd: 0.01 })];
    const report = buildReport(events);
    const output = formatReport(report, "/tmp/test.jsonl");
    expect(output).not.toContain("Latency");
  });

  it("omits errors section when no errors", () => {
    const events = [makeEvent({ kind: "latency", duration_ms: 50 })];
    const report = buildReport(events);
    const output = formatReport(report, "/tmp/test.jsonl");
    expect(output).not.toContain("Top Errors");
  });
});
