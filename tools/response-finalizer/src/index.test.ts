import { describe, expect, it } from "vitest";
import { assertCanRespond, finalizeResponse } from "./index.js";

const now = "2026-10-02T14:00:00.000Z";

describe("response-finalizer", () => {
  it("allows response when all required side effects have fresh completed receipts", () => {
    const report = finalizeResponse({
      now,
      expected: [
        { key: "memory:session-summary", kind: "memory_write", maxAgeMs: 60_000 },
        { key: "obs:turn-receipt", kind: "observability_emit", maxAgeMs: 60_000 },
      ],
      receipts: [
        { key: "memory:session-summary", status: "completed", completedAt: "2026-10-02T13:59:45.000Z", receiptId: "mem-1" },
        { key: "obs:turn-receipt", status: "completed", completedAt: "2026-10-02T13:59:50.000Z", receiptId: "obs-1" },
      ],
    });

    expect(report.allowedToRespond).toBe(true);
    expect(report.completed).toEqual(["memory:session-summary", "obs:turn-receipt"]);
    expect(report.receipt.requiredCount).toBe(2);
    expect(report.receipt.completedRequiredCount).toBe(2);
  });

  it("blocks missing, pending, failed, skipped, and stale required effects", () => {
    const report = finalizeResponse({
      now,
      expected: [
        { key: "payment:receipt", kind: "payment_receipt" },
        { key: "memory:write", kind: "memory_write" },
        { key: "webhook:dispatch", kind: "webhook_dispatch" },
        { key: "obs:emit", kind: "observability_emit" },
        { key: "custom:fresh", kind: "custom", maxAgeMs: 1_000 },
      ],
      receipts: [
        { key: "memory:write", status: "pending" },
        { key: "webhook:dispatch", status: "failed", error: "timeout" },
        { key: "obs:emit", status: "skipped" },
        { key: "custom:fresh", status: "completed", completedAt: "2026-10-02T13:59:00.000Z" },
      ],
    });

    expect(report.allowedToRespond).toBe(false);
    expect(report.missing).toEqual(["payment:receipt"]);
    expect(report.pending).toEqual(["memory:write"]);
    expect(report.failed).toEqual(["webhook:dispatch"]);
    expect(report.skipped).toEqual(["obs:emit"]);
    expect(report.stale).toEqual(["custom:fresh"]);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "missing_required_effect",
      "required_effect_pending",
      "required_effect_failed",
      "required_effect_skipped",
      "required_effect_stale",
    ]);
  });

  it("treats optional missing effects as non-blocking but reports them", () => {
    const report = finalizeResponse({
      now,
      expected: [
        { key: "obs:required", kind: "observability_emit" },
        { key: "webhook:optional", kind: "webhook_dispatch", required: false },
      ],
      receipts: [{ key: "obs:required", status: "completed", completedAt: now }],
    });

    expect(report.allowedToRespond).toBe(true);
    expect(report.optionalMissing).toEqual(["webhook:optional"]);
    expect(report.issues).toEqual([]);
  });

  it("surfaces malformed declarations and orphan receipts", () => {
    const report = finalizeResponse({
      now,
      expected: [
        { key: " ", kind: "custom" },
        { key: "dup", kind: "custom" },
        { key: "dup", kind: "custom", maxAgeMs: 0 },
      ],
      receipts: [
        { key: "dup", status: "completed", completedAt: "not-a-date" },
        { key: "dup", status: "completed", completedAt: now },
        { key: "orphan", status: "completed", completedAt: now },
      ],
    });

    expect(report.allowedToRespond).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "empty_expected_key",
      "duplicate_expected_key",
      "invalid_max_age",
      "duplicate_receipt_key",
      "orphan_receipt",
    ]);
    expect(report.issues.find((issue) => issue.code === "orphan_receipt")?.blocking).toBe(false);
  });

  it("throws with compact reasons when assertCanRespond is used", () => {
    expect(() =>
      assertCanRespond({
        now,
        responseLabel: "paid-handler",
        expected: [{ key: "payment:receipt", kind: "payment_receipt" }],
        receipts: [],
      })
    ).toThrow("Response finalization blocked for paid-handler: missing_required_effect:payment:receipt");
  });
});
