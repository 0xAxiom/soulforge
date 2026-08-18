import { describe, expect, it } from "vitest";

import { auditModelPolicy, formatModelPolicyReport } from "./model-policy.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "cost",
  name: "model.call",
  ok: true,
  at: "2026-08-18T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("model policy audit", () => {
  it("flags denied and unexpected model calls while preserving allowed counts", () => {
    const report = auditModelPolicy([
      {
        ...baseEvent,
        cost_usd: 0.02,
        attributes: {
          model: "gpt-5-mini",
          provider: "gateway-a"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-b",
        cost_usd: 0.08,
        attributes: {
          model: "expensive-reasoner",
          provider: "gateway-a"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-c",
        cost_usd: 0.04,
        attributes: {
          selected_model: "legacy-model",
          provider: "gateway-a"
        }
      }
    ], {
      allowedModels: ["gpt-5-mini", "legacy-model"],
      deniedModels: ["legacy-model"],
      requiredUpstreams: ["gateway-a"]
    });

    expect(report.event_count).toBe(3);
    expect(report.allowed_count).toBe(1);
    expect(report.violation_count).toBe(2);
    expect(report.denied_model_count).toBe(1);
    expect(report.unexpected_model_count).toBe(1);
    expect(report.cost_usd).toBeCloseTo(0.14);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["expensive-reasoner", "legacy-model", "gpt-5-mini"]);
  });

  it("groups by upstream and marks missing model/upstream fields fail-closed", () => {
    const report = auditModelPolicy([
      {
        ...baseEvent,
        ok: true,
        upstream: "Gateway B",
        attributes: {
          model: "gpt-5-mini"
        }
      },
      {
        ...baseEvent,
        trace_id: "trace-missing",
        ok: true,
        name: "model.latency"
      }
    ], {
      dimension: "upstream",
      allowedModels: ["gpt-5-mini"],
      requiredUpstreams: ["gateway-a"]
    });

    expect(report.buckets[0]).toMatchObject({
      key: "unknown-upstream",
      missing_model_count: 1,
      missing_upstream_count: 1,
      violation_count: 2
    });
    expect(report.buckets[1]).toMatchObject({
      key: "gateway-b",
      unexpected_upstream_count: 1,
      violation_count: 1
    });
  });

  it("counts malformed model policy fields without fabricating model names", () => {
    const report = auditModelPolicy([
      {
        ...baseEvent,
        ok: true,
        attributes: {
          model: 123,
          provider: false
        }
      }
    ], { allowedModels: ["gpt-5-mini"], requiredUpstreams: ["gateway-a"] });

    expect(report.malformed_field_count).toBe(2);
    expect(report.missing_model_count).toBe(1);
    expect(report.missing_upstream_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("unknown-model");
    expect(report.buckets[0]?.models).toEqual([{ model: "unknown-model", count: 1 }]);
  });

  it("ignores ordinary non-model telemetry", () => {
    const report = auditModelPolicy([
      {
        trace_id: "trace-tool",
        kind: "tool_call",
        name: "wallet.lookup",
        ok: true,
        at: "2026-08-18T12:00:00.000Z"
      }
    ]);

    expect(report.event_count).toBe(0);
    expect(report.buckets).toHaveLength(0);
  });

  it("validates limit and duplicate policy inputs", () => {
    expect(() => auditModelPolicy([], { limit: 0 })).toThrow("limit must be a positive integer");
    expect(() => auditModelPolicy([], { allowedModels: ["gpt-5", "GPT 5"] })).toThrow("allowedModels must not contain duplicate values");
  });

  it("formats an operator-readable report", () => {
    const report = auditModelPolicy([
      {
        ...baseEvent,
        ok: true,
        cost_usd: 0.01,
        attributes: {
          model: "gpt-5-mini",
          provider: "gateway-a"
        }
      }
    ], { allowedModels: ["gpt-5-mini"], requiredUpstreams: ["gateway-a"] });

    expect(formatModelPolicyReport(report, "daily route")).toContain("SoulForge Model Policy — daily route");
    expect(formatModelPolicyReport(report)).toContain("allowed=1 violations=0");
  });
});
