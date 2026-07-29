import { describe, expect, it } from "vitest";
import { detectRetryStorms, formatRetryStorms } from "./retry-storm.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "wallet.lookup",
    ok: true,
    at: "2026-07-29T14:00:00.000Z",
    tool: "wallet-profiler",
    ...overrides
  };
}

describe("detectRetryStorms", () => {
  it("flags repeated failed attempts by event name", () => {
    const report = detectRetryStorms([
      makeEvent({ ok: false, at: "2026-07-29T14:00:00.000Z", error: { error_class: "timeout", message: "slow" } }),
      makeEvent({ ok: false, at: "2026-07-29T14:00:01.000Z", error: { error_class: "timeout", message: "slow" } }),
      makeEvent({ kind: "error", ok: false, at: "2026-07-29T14:00:02.000Z", error: { error_class: "timeout", message: "slow" } })
    ], { minAttempts: 3 });

    expect(report.storm_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({ key: "wallet.lookup", attempts: 3, failures: 3, storm: true });
    expect(report.buckets[0]?.error_classes).toEqual(["timeout"]);
  });

  it("keeps successful retries visible without marking a storm", () => {
    const report = detectRetryStorms([
      makeEvent({ ok: false, at: "2026-07-29T14:00:00.000Z" }),
      makeEvent({ ok: false, at: "2026-07-29T14:00:01.000Z" }),
      makeEvent({ ok: true, at: "2026-07-29T14:00:02.000Z" })
    ], { minAttempts: 3, minFailures: 3 });

    expect(report.storm_count).toBe(0);
    expect(report.buckets[0]).toMatchObject({ attempts: 3, failures: 2, successes: 1, storm: false });
  });

  it("groups by tool with stable unknown buckets", () => {
    const report = detectRetryStorms([
      makeEvent({ tool: "", ok: false }),
      makeEvent({ tool: undefined, ok: false, at: "2026-07-29T14:00:01.000Z" }),
      makeEvent({ tool: "wallet-profiler", ok: false, at: "2026-07-29T14:00:02.000Z" })
    ], { dimension: "tool", minAttempts: 2, minFailures: 2 });

    expect(report.buckets.map((bucket) => bucket.key)).toContain("unknown-tool");
    expect(report.buckets.find((bucket) => bucket.key === "unknown-tool")?.storm).toBe(true);
  });

  it("uses the densest configured time window", () => {
    const report = detectRetryStorms([
      makeEvent({ ok: false, at: "2026-07-29T14:00:00.000Z" }),
      makeEvent({ ok: false, at: "2026-07-29T14:00:01.000Z" }),
      makeEvent({ ok: false, at: "2026-07-29T14:10:00.000Z" })
    ], { minAttempts: 3, minFailures: 3, windowMs: 2_000 });

    expect(report.buckets[0]).toMatchObject({ attempts: 2, failures: 2, storm: false });
  });

  it("limits visible buckets without hiding aggregate storm count", () => {
    const report = detectRetryStorms([
      makeEvent({ name: "a", ok: false }),
      makeEvent({ name: "a", ok: false, at: "2026-07-29T14:00:01.000Z" }),
      makeEvent({ name: "b", ok: false, at: "2026-07-29T14:00:02.000Z" }),
      makeEvent({ name: "b", ok: false, at: "2026-07-29T14:00:03.000Z" })
    ], { minAttempts: 2, minFailures: 2, limit: 1 });

    expect(report.total_buckets).toBe(2);
    expect(report.storm_count).toBe(2);
    expect(report.buckets).toHaveLength(1);
  });

  it("validates thresholds", () => {
    expect(() => detectRetryStorms([], { minAttempts: 0 })).toThrow("positive integer");
    expect(() => detectRetryStorms([], { windowMs: -1 })).toThrow("positive integer");
  });
});

describe("formatRetryStorms", () => {
  it("prints an operator-readable storm report", () => {
    const report = detectRetryStorms([
      makeEvent({ ok: false }),
      makeEvent({ ok: false, at: "2026-07-29T14:00:01.000Z" })
    ], { minAttempts: 2, minFailures: 2 });

    const output = formatRetryStorms(report, "demo");

    expect(output).toContain("SoulForge Retry Storms — demo");
    expect(output).toContain("storms=1");
    expect(output).toContain("wallet.lookup");
  });
});
