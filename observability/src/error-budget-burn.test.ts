import { describe, expect, it } from "vitest";
import { buildErrorBudgetBurnReport, formatErrorBudgetBurnReport } from "./error-budget-burn.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "wallet.lookup",
    ok: true,
    at: "2026-09-21T12:00:00.000Z",
    tool: "wallet-profiler",
    ...overrides
  };
}

describe("buildErrorBudgetBurnReport", () => {
  it("pages on fast burn in the short window", () => {
    const report = buildErrorBudgetBurnReport([
      event({ ok: false, at: "2026-09-21T11:59:00.000Z" }),
      event({ ok: false, at: "2026-09-21T11:58:00.000Z" }),
      event({ ok: true, at: "2026-09-21T11:57:00.000Z" }),
      event({ ok: true, at: "2026-09-21T11:56:00.000Z" })
    ], {
      now: "2026-09-21T12:00:00.000Z",
      shortWindowMs: 5 * 60 * 1000,
      longWindowMs: 60 * 60 * 1000,
      targetSuccessRate: 0.99,
      pageBurnRate: 10,
      minEvents: 2
    });

    expect(report.page_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "wallet-profiler",
      status: "page",
      short_event_count: 4,
      short_failure_count: 2,
      short_burn_rate: 50
    });
  });

  it("watches on sustained long-window burn even when short window is quiet", () => {
    const report = buildErrorBudgetBurnReport([
      event({ ok: false, at: "2026-09-21T11:10:00.000Z" }),
      event({ ok: true, at: "2026-09-21T11:20:00.000Z" }),
      event({ ok: true, at: "2026-09-21T11:30:00.000Z" }),
      event({ ok: true, at: "2026-09-21T11:59:00.000Z" })
    ], {
      now: "2026-09-21T12:00:00.000Z",
      shortWindowMs: 5 * 60 * 1000,
      longWindowMs: 60 * 60 * 1000,
      targetSuccessRate: 0.9,
      watchBurnRate: 2,
      pageBurnRate: 5,
      minEvents: 1
    });

    expect(report.watch_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({ status: "watch", short_burn_rate: 0, long_burn_rate: 2.5 });
  });

  it("groups by requested dimension and keeps unknown keys stable", () => {
    const report = buildErrorBudgetBurnReport([
      event({ tool: "", ok: false }),
      event({ tool: undefined, ok: true, at: "2026-09-21T11:59:00.000Z" }),
      event({ tool: "registry-scanner", ok: false, at: "2026-09-21T11:58:00.000Z" })
    ], {
      dimension: "tool",
      now: "2026-09-21T12:00:00.000Z",
      targetSuccessRate: 0.9,
      pageBurnRate: 1,
      watchBurnRate: 0.5,
      minEvents: 1
    });

    expect(report.buckets.map((bucket) => bucket.key)).toContain("unknown-tool");
    expect(report.buckets.map((bucket) => bucket.key)).toContain("registry-scanner");
  });

  it("counts malformed and outside-window events without poisoning buckets", () => {
    const report = buildErrorBudgetBurnReport([
      event({ at: "not-a-date", ok: false }),
      event({ at: "2026-09-21T10:00:00.000Z", ok: false }),
      event({ at: "2026-09-21T11:59:00.000Z", ok: true })
    ], { now: "2026-09-21T12:00:00.000Z", longWindowMs: 60 * 60 * 1000 });

    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.outside_long_window_count).toBe(1);
    expect(report.bucket_count).toBe(1);
  });

  it("limits visible buckets while preserving aggregate counts", () => {
    const report = buildErrorBudgetBurnReport([
      event({ tool: "a", ok: false }),
      event({ tool: "b", ok: false, at: "2026-09-21T11:59:00.000Z" })
    ], { now: "2026-09-21T12:00:00.000Z", targetSuccessRate: 0.9, pageBurnRate: 1, watchBurnRate: 0.5, limit: 1 });

    expect(report.bucket_count).toBe(2);
    expect(report.page_count).toBe(2);
    expect(report.buckets).toHaveLength(1);
    expect(report.omitted_bucket_count).toBe(1);
  });

  it("validates SLO and window options", () => {
    expect(() => buildErrorBudgetBurnReport([], { shortWindowMs: 0 })).toThrow("shortWindowMs");
    expect(() => buildErrorBudgetBurnReport([], { shortWindowMs: 10, longWindowMs: 5 })).toThrow("shortWindowMs must be <= longWindowMs");
    expect(() => buildErrorBudgetBurnReport([], { targetSuccessRate: 1 })).toThrow("targetSuccessRate");
    expect(() => buildErrorBudgetBurnReport([], { watchBurnRate: 10, pageBurnRate: 2 })).toThrow("watchBurnRate");
  });
});

describe("formatErrorBudgetBurnReport", () => {
  it("prints an operator-readable burn report", () => {
    const report = buildErrorBudgetBurnReport([
      event({ ok: false }),
      event({ ok: true, at: "2026-09-21T11:59:00.000Z" })
    ], { now: "2026-09-21T12:00:00.000Z", targetSuccessRate: 0.9, pageBurnRate: 2 });

    const output = formatErrorBudgetBurnReport(report, "demo");

    expect(output).toContain("SoulForge Error Budget Burn — demo");
    expect(output).toContain("page=1");
    expect(output).toContain("wallet-profiler");
  });
});
