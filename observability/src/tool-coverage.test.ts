import { describe, expect, it } from "vitest";
import { auditToolCoverage, formatToolCoverage } from "./tool-coverage.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-tool-coverage",
  session_id: "session-a",
  kind: "tool_call" as const,
  name: "tool.invoke",
  ok: true,
  at: "2026-08-06T14:00:00.000Z"
};

describe("auditToolCoverage", () => {
  it("marks expected tools covered when successful calls are present", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "wallet-profiler" },
      { ...baseEvent, tool: "registry-scanner", at: "2026-08-06T14:01:00.000Z" }
    ];

    const report = auditToolCoverage(events, ["wallet-profiler", { tool: "registry-scanner", minCalls: 1 }]);

    expect(report.covered_tool_count).toBe(2);
    expect(report.missing_tool_count).toBe(0);
    expect(report.buckets.map((bucket) => bucket.status)).toEqual(["covered", "covered"]);
  });

  it("separates missing tools from observed failures", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "bankr", ok: false },
      { ...baseEvent, kind: "error", name: "memory.recall", ok: false, tool: "memory", at: "2026-08-06T14:02:00.000Z" }
    ];

    const report = auditToolCoverage(events, ["bankr", "memory", "wallet-profiler"]);
    const statuses = new Map(report.buckets.map((bucket) => [bucket.tool, bucket.status]));

    expect(statuses.get("bankr")).toBe("failed");
    expect(statuses.get("memory")).toBe("failed");
    expect(statuses.get("wallet-profiler")).toBe("missing");
    expect(report.failed_tool_count).toBe(2);
    expect(report.missing_tool_count).toBe(1);
  });

  it("allows presence-only expected tools when success is not required", () => {
    const report = auditToolCoverage([
      { ...baseEvent, tool: "best-effort-scraper", ok: false }
    ], [{ tool: "best-effort-scraper", requireSuccess: false }]);

    expect(report.buckets[0]?.status).toBe("covered");
    expect(report.buckets[0]?.failed_calls).toBe(1);
  });

  it("reports unexpected tool calls without losing expected limit counts", () => {
    const report = auditToolCoverage([
      { ...baseEvent, tool: "wallet-profiler" },
      { ...baseEvent, tool: "rogue-tool", at: "2026-08-06T14:03:00.000Z" },
      { ...baseEvent, tool: "extra-tool", at: "2026-08-06T14:04:00.000Z" }
    ], ["wallet-profiler", "registry-scanner"], { limit: 1 });

    expect(report.buckets).toHaveLength(1);
    expect(report.omitted_expected_tool_count).toBe(1);
    expect(report.unexpected_tool_count).toBe(2);
    expect(report.unexpected.map((tool) => tool.tool)).toEqual(["extra-tool", "rogue-tool"]);
  });

  it("fails closed for duplicate expected tools and invalid limits", () => {
    expect(() => auditToolCoverage([], ["wallet", "wallet"])).toThrow(/duplicated/);
    expect(() => auditToolCoverage([], ["wallet"], { limit: 0 })).toThrow(/limit/);
    expect(() => auditToolCoverage([], [{ tool: "wallet", minCalls: 0 }])).toThrow(/minCalls/);
  });
});

describe("formatToolCoverage", () => {
  it("renders an operator-facing coverage summary", () => {
    const report = auditToolCoverage([
      { ...baseEvent, tool: "wallet-profiler" }
    ], ["wallet-profiler", "registry-scanner"]);

    const text = formatToolCoverage(report, "demo");
    expect(text).toContain("SoulForge Tool Coverage — demo");
    expect(text).toContain("registry-scanner: missing");
  });
});
