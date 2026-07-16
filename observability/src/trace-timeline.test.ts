import { describe, expect, it } from "vitest";
import { buildTraceTimeline, formatTraceTimeline } from "./trace-timeline.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    kind: "tool_call",
    name: "tool.run",
    ok: true,
    at: "2026-07-14T19:00:00.000Z",
    ...overrides
  };
}

describe("buildTraceTimeline", () => {
  it("sorts events by timestamp and computes gaps, totals, and failures", () => {
    const events = [
      makeEvent({ name: "third", at: "2026-07-14T19:00:03.000Z", duration_ms: 30, cost_usd: 0.002, ok: false }),
      makeEvent({ name: "first", at: "2026-07-14T19:00:00.000Z", duration_ms: 10, cost_usd: 0.001 }),
      makeEvent({ name: "second", at: "2026-07-14T19:00:01.250Z", duration_ms: 20 })
    ];

    const report = buildTraceTimeline(events);
    const trace = report.traces[0];

    expect(report.total_events).toBe(3);
    expect(trace?.events.map((event) => event.name)).toEqual(["first", "second", "third"]);
    expect(trace?.events.map((event) => event.gap_ms)).toEqual([undefined, 1250, 1750]);
    expect(trace?.total_duration_ms).toBe(60);
    expect(trace?.total_cost_usd).toBe(0.003);
    expect(trace?.failure_count).toBe(1);
  });

  it("filters by trace id and limits trace count", () => {
    const events = [
      makeEvent({ trace_id: "trace-a", at: "2026-07-14T19:00:00.000Z" }),
      makeEvent({ trace_id: "trace-b", at: "2026-07-14T19:01:00.000Z" })
    ];

    const filtered = buildTraceTimeline(events, { traceId: "trace-b" });
    const limited = buildTraceTimeline(events, { limit: 1 });

    expect(filtered.total_events).toBe(1);
    expect(filtered.traces[0]?.trace_id).toBe("trace-b");
    expect(limited.traces).toHaveLength(1);
  });

  it("reports orphan parent turns without failing the timeline", () => {
    const report = buildTraceTimeline([
      makeEvent({ turn_id: "child", parent_turn_id: "missing-parent" })
    ]);

    expect(report.traces[0]?.orphan_parent_turn_ids).toEqual(["missing-parent"]);
  });

  it("validates limits", () => {
    expect(() => buildTraceTimeline([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatTraceTimeline", () => {
  it("prints a readable per-event timeline", () => {
    const report = buildTraceTimeline([
      makeEvent({ turn_id: "turn-1", tool: "wallet-profiler", duration_ms: 42, cost_usd: 0.01 })
    ]);

    const output = formatTraceTimeline(report, "demo");

    expect(output).toContain("SoulForge Trace Timeline — demo");
    expect(output).toContain("trace trace-1");
    expect(output).toContain("tool=wallet-profiler");
    expect(output).toContain("duration=42ms");
  });
});
