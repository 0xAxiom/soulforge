import { describe, expect, it } from "vitest";
import { buildHandoffQualityReport, formatHandoffQualityReport } from "./handoff-quality.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-handoff-quality",
  session_id: "session-a",
  kind: "handoff" as const,
  name: "router.handoff",
  ok: true,
  at: "2026-08-24T02:00:00.000Z"
};

describe("buildHandoffQualityReport", () => {
  it("groups handoff success and failure rates by source to target route", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        attributes: {
          source_agent: "dispatcher",
          target_agent: "researcher",
          briefing_hash: "brief-a",
          handoff_receipt_id: "handoff-1"
        }
      },
      {
        ...baseEvent,
        ok: false,
        attributes: {
          source_agent: "dispatcher",
          target_agent: "researcher",
          briefing_hash: "brief-b",
          handoff_receipt_id: "handoff-2"
        }
      },
      {
        ...baseEvent,
        attributes: {
          source_agent: "dispatcher",
          target_agent: "writer",
          briefing_hash: "brief-c",
          handoff_receipt_id: "handoff-3"
        }
      }
    ];

    const report = buildHandoffQualityReport(events);

    expect(report.total_handoff_count).toBe(3);
    expect(report.total_success_count).toBe(2);
    expect(report.total_failure_count).toBe(1);
    expect(report.buckets.find((bucket) => bucket.key === "dispatcher->researcher")).toMatchObject({
      handoff_count: 2,
      success_count: 1,
      failure_count: 1,
      success_rate: 0.5,
      failure_rate: 0.5
    });
  });

  it("flags missing target, missing briefing, missing receipts, and malformed attributes", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        tool: undefined,
        attributes: {
          source_agent: "dispatcher",
          target_agent: 42,
          briefing_hash: "",
          handoff_receipt_id: false
        }
      }
    ];

    const report = buildHandoffQualityReport(events);

    expect(report.buckets[0]).toMatchObject({
      key: "dispatcher->unknown-target",
      missing_target_count: 1,
      missing_briefing_count: 1,
      missing_receipt_count: 1,
      malformed_attribute_count: 2
    });
  });

  it("supports alternate dimensions, cost averages, limits, and fail-closed invalid limits", () => {
    const events: ObservationEvent[] = [
      {
        ...baseEvent,
        session_id: "session-a",
        cost_usd: 0.04,
        attributes: { source_agent: "dispatcher", target_agent: "researcher", briefing_hash: "a", receipt_id: "r1" }
      },
      {
        ...baseEvent,
        session_id: "session-a",
        cost_usd: 0.02,
        attributes: { source_agent: "dispatcher", target_agent: "researcher", briefing_hash: "b", receipt_id: "r2" }
      },
      {
        ...baseEvent,
        session_id: "session-b",
        attributes: { source_agent: "dispatcher", target_agent: "writer", briefing_hash: "c", receipt_id: "r3" }
      }
    ];

    const report = buildHandoffQualityReport(events, { dimension: "session_id", limit: 1 });

    expect(report.bucket_count).toBe(2);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({ key: "session-a", avg_cost_usd: 0.03 });
    expect(() => buildHandoffQualityReport([], { limit: 0 })).toThrow(/limit/);
  });

  it("ignores non-handoff telemetry", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call", name: "tool.run" },
      { ...baseEvent, kind: "error", name: "handoff.error", ok: false }
    ];

    const report = buildHandoffQualityReport(events);

    expect(report.total_handoff_count).toBe(0);
    expect(report.buckets).toHaveLength(0);
  });
});

describe("formatHandoffQualityReport", () => {
  it("renders an operator-facing handoff summary", () => {
    const report = buildHandoffQualityReport([
      {
        ...baseEvent,
        ok: false,
        attributes: { source_agent: "dispatcher", target_agent: "researcher" }
      }
    ]);

    const text = formatHandoffQualityReport(report, "demo");

    expect(text).toContain("SoulForge Handoff Quality — demo");
    expect(text).toContain("dispatcher->researcher");
    expect(text).toContain("missing_briefings=1");
  });
});
