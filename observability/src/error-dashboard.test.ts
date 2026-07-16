import { describe, expect, it } from "vitest";
import { buildErrorDashboard, formatErrorDashboard } from "./error-dashboard.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    kind: "tool_call",
    name: "agent.step",
    ok: true,
    at: "2026-07-13T14:00:00.000Z",
    ...overrides
  };
}

describe("buildErrorDashboard", () => {
  it("groups every event by dimension and ranks buckets by failure rate", () => {
    const events = [
      makeEvent({ tool: "wallet-profiler", ok: true }),
      makeEvent({ tool: "wallet-profiler", ok: false, error: { error_class: "UpstreamTimeout", message: "slow" } }),
      makeEvent({ tool: "registry-scanner", ok: false, kind: "error", error: { error_class: "BadManifest", message: "bad" } }),
      makeEvent({ tool: "registry-scanner", ok: false, kind: "error", error: { error_class: "BadManifest", message: "bad again" } })
    ];

    const report = buildErrorDashboard(events, { dimension: "tool" });

    expect(report.total_events).toBe(4);
    expect(report.failures).toBe(3);
    expect(report.failure_rate).toBe(75);
    expect(report.buckets).toHaveLength(2);
    expect(report.buckets[0]?.key).toBe("registry-scanner");
    expect(report.buckets[0]?.failure_rate).toBe(100);
    expect(report.buckets[0]?.top_error_class).toBe("BadManifest");
    expect(report.buckets[1]?.key).toBe("wallet-profiler");
    expect(report.buckets[1]?.failure_rate).toBe(50);
  });

  it("counts error events without error details as unknown_error", () => {
    const report = buildErrorDashboard([
      makeEvent({ kind: "error", ok: false, error: undefined })
    ]);

    expect(report.buckets[0]?.error_classes).toEqual([{ error_class: "unknown_error", count: 1 }]);
  });

  it("counts non-error failed events as failed_event", () => {
    const report = buildErrorDashboard([
      makeEvent({ kind: "latency", ok: false, duration_ms: 900, error: undefined })
    ]);

    expect(report.buckets[0]?.error_classes).toEqual([{ error_class: "failed_event", count: 1 }]);
  });

  it("honors limit and validates options", () => {
    const report = buildErrorDashboard([
      makeEvent({ tool: "a", ok: false }),
      makeEvent({ tool: "b", ok: false })
    ], { dimension: "tool", limit: 1 });

    expect(report.buckets).toHaveLength(1);
    expect(() => buildErrorDashboard([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatErrorDashboard", () => {
  it("prints a human-readable error dashboard", () => {
    const report = buildErrorDashboard([
      makeEvent({ tool: "wallet-profiler", ok: true }),
      makeEvent({ tool: "wallet-profiler", kind: "error", ok: false, error: { error_class: "RpcError", message: "down" } })
    ], { dimension: "tool" });

    const output = formatErrorDashboard(report, "demo");

    expect(output).toContain("SoulForge Error Dashboard — demo");
    expect(output).toContain("wallet-profiler");
    expect(output).toContain("failures=1/2");
    expect(output).toContain("RpcError:1");
  });
});
