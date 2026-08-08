import { describe, expect, it } from "vitest";
import { auditTelemetryCoverage, formatTelemetryCoverage } from "./telemetry-coverage.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  session_id: "session-a",
  turn_id: "turn-1",
  name: "agent.turn",
  ok: true,
  at: "2026-08-08T14:00:00.000Z"
};

describe("auditTelemetryCoverage", () => {
  it("marks a trace covered when every expected telemetry kind is present", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call" },
      { ...baseEvent, kind: "latency", duration_ms: 125, at: "2026-08-08T14:00:01.000Z" },
      { ...baseEvent, kind: "cost", cost_usd: 0.01, at: "2026-08-08T14:00:02.000Z" }
    ];

    const report = auditTelemetryCoverage(events, ["tool_call", "latency", "cost"]);

    expect(report.covered_scope_count).toBe(1);
    expect(report.missing_scope_count).toBe(0);
    expect(report.buckets[0]?.status).toBe("covered");
  });

  it("reports missing required event kinds per session with stable unknown buckets", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call", session_id: "" },
      { ...baseEvent, kind: "receipt", session_id: "session-b", trace_id: "trace-b" }
    ];

    const report = auditTelemetryCoverage(events, ["tool_call", "receipt"], { dimension: "session_id" });
    const statuses = new Map(report.buckets.map((bucket) => [bucket.scope, bucket.status]));

    expect(statuses.get("unknown-session")).toBe("missing");
    expect(statuses.get("session-b")).toBe("missing");
    expect(report.missing_scope_count).toBe(2);
  });

  it("supports empty expected scopes and preserves omitted counts under limit", () => {
    const report = auditTelemetryCoverage([
      { ...baseEvent, kind: "tool_call" }
    ], ["tool_call", "latency"], {
      includeEmptyScopes: ["trace-empty"],
      limit: 1
    });

    expect(report.scope_count).toBe(2);
    expect(report.buckets).toHaveLength(1);
    expect(report.buckets[0]?.scope).toBe("trace-empty");
    expect(report.omitted_scope_count).toBe(1);
  });

  it("fails closed for duplicate expected kinds and invalid limits", () => {
    expect(() => auditTelemetryCoverage([], ["cost", "cost"])).toThrow(/duplicated/);
    expect(() => auditTelemetryCoverage([], [])).toThrow(/non-empty/);
    expect(() => auditTelemetryCoverage([], ["cost"], { limit: 0 })).toThrow(/limit/);
    expect(() => auditTelemetryCoverage([], [{ kind: "latency", minEvents: 0 }])).toThrow(/minEvents/);
  });
});

describe("formatTelemetryCoverage", () => {
  it("renders an operator-facing coverage summary", () => {
    const report = auditTelemetryCoverage([
      { ...baseEvent, kind: "tool_call" }
    ], ["tool_call", "receipt"]);

    const text = formatTelemetryCoverage(report, "demo");
    expect(text).toContain("SoulForge Telemetry Coverage — demo");
    expect(text).toContain("missing receipt 0/1");
  });
});
