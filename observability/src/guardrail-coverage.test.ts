import { describe, expect, it } from "vitest";
import { auditGuardrailCoverage, formatGuardrailCoverage } from "./guardrail-coverage.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-guardrails",
  session_id: "session-a",
  kind: "guardrail" as const,
  name: "spend-cap",
  tool: "bankr-swap",
  ok: true,
  at: "2026-08-11T10:00:00.000Z"
};

describe("auditGuardrailCoverage", () => {
  it("groups guardrail telemetry and marks healthy expected checks", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent },
      { ...baseEvent, name: "domain-allowlist", at: "2026-08-11T10:00:01.000Z" }
    ];

    const report = auditGuardrailCoverage(events, {
      expected: [
        { name: "spend-cap", tool: "bankr-swap" },
        { name: "domain-allowlist", tool: "bankr-swap" }
      ]
    });

    expect(report.guardrail_event_count).toBe(2);
    expect(report.buckets[0]).toMatchObject({
      key: "bankr-swap",
      status: "healthy",
      pass_count: 2,
      missing_expected: []
    });
  });

  it("surfaces missing expected guardrails and required block receipts", () => {
    const report = auditGuardrailCoverage([
      { ...baseEvent, ok: false, attributes: { decision: "block" } }
    ], {
      expected: [
        { name: "spend-cap", tool: "bankr-swap", require_block_receipt: true },
        { name: "pii-redaction", tool: "bankr-swap" }
      ]
    });

    expect(report.buckets[0]?.status).toBe("missing");
    expect(report.buckets[0]?.block_count).toBe(1);
    expect(report.buckets[0]?.missing_expected).toEqual(["pii-redaction"]);
    expect(report.buckets[0]?.missing_block_receipts).toEqual([]);
  });

  it("counts malformed guardrails without hiding the bucket", () => {
    const report = auditGuardrailCoverage([
      { ...baseEvent, name: "", at: "not-a-date" }
    ]);

    expect(report.malformed_guardrail_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({ key: "bankr-swap", status: "malformed" });
  });

  it("sorts missing and failing buckets before healthy ones and respects limits", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "healthy" },
      { ...baseEvent, tool: "failing", ok: false },
      { ...baseEvent, tool: "missing" }
    ];

    const report = auditGuardrailCoverage(events, {
      expected: [
        { name: "spend-cap", tool: "healthy" },
        { name: "spend-cap", tool: "failing" },
        { name: "pii-redaction", tool: "missing" }
      ],
      limit: 2
    });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["missing", "failing"]);
  });

  it("fails closed for invalid expectations", () => {
    expect(() => auditGuardrailCoverage([], { limit: 0 })).toThrow(/limit/);
    expect(() => auditGuardrailCoverage([], { expected: [{ name: "" }] })).toThrow(/name/);
    expect(() => auditGuardrailCoverage([], { expected: [{ name: "spend-cap", min_passes: 0 }] })).toThrow(/min_passes/);
    expect(() => auditGuardrailCoverage([], { expected: [{ name: "spend-cap" }, { name: "spend-cap" }] })).toThrow(/Duplicate/);
  });
});

describe("formatGuardrailCoverage", () => {
  it("renders an operator-facing guardrail coverage report", () => {
    const report = auditGuardrailCoverage([{ ...baseEvent }], {
      expected: [{ name: "spend-cap", tool: "bankr-swap" }]
    });

    const text = formatGuardrailCoverage(report, "demo");

    expect(text).toContain("SoulForge Guardrail Coverage — demo");
    expect(text).toContain("bankr-swap: healthy");
  });
});
