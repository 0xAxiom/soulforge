import { describe, expect, it } from "vitest";
import { auditHeartbeats, formatHeartbeats } from "./heartbeat.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "2026-07-30T14:00:00.000Z",
    tool: "planner",
    ...overrides
  };
}

describe("auditHeartbeats", () => {
  it("classifies fresh, stale, and missing expected event streams", () => {
    const report = auditHeartbeats([
      event({ name: "cron.fire", at: "2026-07-30T13:59:00.000Z" }),
      event({ name: "eval.pass", at: "2026-07-30T13:30:00.000Z" })
    ], {
      now: "2026-07-30T14:00:00.000Z",
      expectations: [
        { key: "cron.fire", maxAgeMs: 5 * 60 * 1000 },
        { key: "eval.pass", maxAgeMs: 10 * 60 * 1000 },
        { key: "receipt.write", maxAgeMs: 60 * 1000 }
      ]
    });

    expect(report.fresh_count).toBe(1);
    expect(report.stale_count).toBe(1);
    expect(report.missing_count).toBe(1);
    expect(report.buckets.map((bucket) => `${bucket.key}:${bucket.status}`)).toEqual([
      "receipt.write:missing",
      "eval.pass:stale",
      "cron.fire:fresh"
    ]);
  });

  it("uses the latest valid timestamp and tracks malformed timestamps separately", () => {
    const report = auditHeartbeats([
      event({ name: "sink.flush", at: "not-a-date", ok: false }),
      event({ name: "sink.flush", at: "2026-07-30T13:59:59.000Z", ok: true })
    ], {
      now: "2026-07-30T14:00:00.000Z",
      expectations: [{ key: "sink.flush", maxAgeMs: 5_000 }]
    });

    expect(report.malformed_timestamps).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "sink.flush",
      status: "fresh",
      age_ms: 1_000,
      last_event_ok: true,
      malformed_timestamps: 1
    });
  });

  it("can include unexpected streams without hiding aggregate counts when limited", () => {
    const report = auditHeartbeats([
      event({ name: "expected", at: "2026-07-30T13:59:59.000Z" }),
      event({ name: "surprise", at: "2026-07-30T13:59:58.000Z" })
    ], {
      now: "2026-07-30T14:00:00.000Z",
      includeUnexpected: true,
      limit: 1,
      expectations: [{ key: "expected", maxAgeMs: 5_000 }]
    });

    expect(report.fresh_count).toBe(1);
    expect(report.unexpected_count).toBe(1);
    expect(report.total_buckets).toBe(2);
    expect(report.buckets).toHaveLength(1);
  });

  it("groups by alternate dimensions with stable unknown buckets", () => {
    const report = auditHeartbeats([
      event({ tool: undefined, at: "2026-07-30T13:59:59.000Z" }),
      event({ tool: "wallet-profiler", at: "2026-07-30T13:59:58.000Z" })
    ], {
      dimension: "tool",
      now: "2026-07-30T14:00:00.000Z",
      expectations: [
        { key: "unknown-tool", maxAgeMs: 5_000 },
        { key: "wallet-profiler", maxAgeMs: 5_000 }
      ]
    });

    expect(report.buckets.map((bucket) => bucket.key).sort()).toEqual(["unknown-tool", "wallet-profiler"]);
    expect(report.missing_count).toBe(0);
  });

  it("validates expectation shape and clock inputs", () => {
    expect(() => auditHeartbeats([], { now: "nope", expectations: [] })).toThrow("valid date");
    expect(() => auditHeartbeats([], { expectations: [{ key: "", maxAgeMs: 1 }] })).toThrow("non-empty");
    expect(() => auditHeartbeats([], { expectations: [{ key: "x", maxAgeMs: 0 }] })).toThrow("positive number");
    expect(() => auditHeartbeats([], { expectations: [{ key: "x", maxAgeMs: 1 }, { key: "x", maxAgeMs: 2 }] })).toThrow("Duplicate");
  });
});

describe("formatHeartbeats", () => {
  it("prints an operator-readable heartbeat audit", () => {
    const report = auditHeartbeats([event({ name: "cron.fire" })], {
      now: "2026-07-30T14:00:01.000Z",
      expectations: [{ key: "cron.fire", maxAgeMs: 5_000, description: "twice-daily build cron" }]
    });

    const text = formatHeartbeats(report, "demo");

    expect(text).toContain("SoulForge Heartbeats — demo");
    expect(text).toContain("fresh=1");
    expect(text).toContain("twice-daily build cron");
  });
});
