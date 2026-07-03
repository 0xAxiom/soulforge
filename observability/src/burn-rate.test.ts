import { describe, expect, it } from "vitest";
import { forecastBurnRate, formatBurnRate } from "./burn-rate.js";
import type { ObservationEvent } from "./types.js";

const now = "2026-07-03T12:00:00.000Z";

function cost(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    kind: "cost",
    name: "llm.call",
    ok: true,
    at: now,
    ...overrides,
  };
}

describe("forecastBurnRate", () => {
  it("forecasts exhaustion from cost events inside the rolling window", () => {
    const report = forecastBurnRate(
      [
        cost({ at: "2026-07-03T10:00:00.000Z", cost_usd: 3 }),
        cost({ at: "2026-07-03T11:00:00.000Z", cost_usd: 1 }),
        cost({ at: "2026-07-01T12:00:00.000Z", cost_usd: 2 }),
      ],
      10,
      { now, windowHours: 4 },
    );

    expect(report.spent_usd).toBe(6);
    expect(report.remaining_usd).toBe(4);
    expect(report.window_cost_usd).toBe(4);
    expect(report.burn_rate_usd_per_hour).toBe(1);
    expect(report.hours_until_exhaustion).toBe(4);
    expect(report.projected_exhaustion_at).toBe("2026-07-03T16:00:00.000Z");
  });

  it("does not project exhaustion when the active window has no cost", () => {
    const report = forecastBurnRate(
      [cost({ at: "2026-07-01T12:00:00.000Z", cost_usd: 7 })],
      10,
      { now, windowHours: 2 },
    );

    expect(report.spent_usd).toBe(7);
    expect(report.window_cost_usd).toBe(0);
    expect(report.burn_rate_usd_per_hour).toBe(0);
    expect(report.projected_exhaustion_at).toBeNull();
    expect(report.hours_until_exhaustion).toBeNull();
  });

  it("counts malformed timestamps in total spend but excludes them from the forecast window", () => {
    const report = forecastBurnRate(
      [
        cost({ at: "not-a-date", cost_usd: 2 }),
        cost({ at: "2026-07-03T11:30:00.000Z", cost_usd: 1 }),
      ],
      10,
      { now, windowHours: 1 },
    );

    expect(report.spent_usd).toBe(3);
    expect(report.window_cost_usd).toBe(1);
    expect(report.window_event_count).toBe(1);
  });

  it("rejects invalid windows", () => {
    expect(() => forecastBurnRate([], 10, { now, windowHours: 0 })).toThrow(/windowHours/);
  });

  it("formats an operator-readable report", () => {
    const report = forecastBurnRate(
      [cost({ at: "2026-07-03T11:00:00.000Z", cost_usd: 2 })],
      10,
      { now, windowHours: 2 },
    );

    expect(formatBurnRate(report, "demo")).toContain("SoulForge Budget Burn Rate — demo");
    expect(formatBurnRate(report, "demo")).toContain("Projection:");
  });
});
