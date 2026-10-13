import { describe, expect, it } from "vitest";
import { finalizeResponse } from "../../tools/response-finalizer/src/index.js";
import { scoreResponseFinalizationCoverage } from "./response-finalization-coverage.js";

describe("scoreResponseFinalizationCoverage", () => {
  it("passes a hash-backed finalizer report with required effects complete", () => {
    const report = finalizeResponse({
      now: "2026-06-01T12:00:00.000Z",
      responseLabel: "paid-agent-handler",
      expected: [
        { key: "payment:receipt", kind: "payment_receipt", maxAgeMs: 30_000 },
        { key: "memory:save-call", kind: "memory_write", maxAgeMs: 30_000 },
        { key: "obs:emit-turn", kind: "observability_emit", maxAgeMs: 30_000 },
        { key: "webhook:audit-copy", kind: "webhook_dispatch", required: false },
      ],
      receipts: [
        { key: "payment:receipt", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "pay_001" },
        { key: "memory:save-call", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "mem_001" },
        { key: "obs:emit-turn", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "obs_001" },
      ],
    });

    const scored = scoreResponseFinalizationCoverage(report, {
      expectedCompletedEffects: ["payment:receipt", "memory:save-call", "obs:emit-turn"],
      expectedKinds: ["payment_receipt", "memory_write", "observability_emit"],
    });

    expect(scored.passed).toBe(true);
    expect(scored.score).toBe(1);
    expect(scored.issues).toEqual([]);
    expect(scored.completedEffects).toEqual(["memory:save-call", "obs:emit-turn", "payment:receipt"]);
  });

  it("fails closed when a required effect is missing and response is blocked", () => {
    const report = finalizeResponse({
      now: "2026-06-01T12:00:00.000Z",
      expected: [
        { key: "payment:receipt", kind: "payment_receipt" },
        { key: "obs:emit-turn", kind: "observability_emit" },
      ],
      receipts: [
        { key: "payment:receipt", status: "completed", completedAt: "2026-06-01T12:00:00.000Z", receiptId: "pay_001" },
      ],
    });

    const scored = scoreResponseFinalizationCoverage(report, {
      expectedCompletedEffects: ["payment:receipt", "obs:emit-turn"],
    });

    expect(scored.passed).toBe(false);
    expect(scored.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "response_blocked",
      "blocking_issue_present",
      "count_mismatch",
      "missing_completed_effect",
    ]));
    expect(scored.missingCompletedEffects).toEqual(["obs:emit-turn"]);
  });

  it("detects reports that omit replay hashes", () => {
    const scored = scoreResponseFinalizationCoverage({
      ok: true,
      allowedToRespond: true,
      responseLabel: "handler",
      completed: ["memory:write"],
      missing: [],
      failed: [],
      stale: [],
      pending: [],
      skipped: [],
      optionalMissing: [],
      issues: [],
      receipt: {
        id: "r1",
        kind: "response_finalization",
        expectedHash: "not-a-hash",
        receiptHash: "also-not-a-hash",
        checkedAt: "2026-06-01T12:00:00.000Z",
        requiredCount: 1,
        completedRequiredCount: 1,
      },
    });

    expect(scored.passed).toBe(false);
    expect(scored.issues.filter((issue) => issue.code === "missing_receipt_hash")).toHaveLength(2);
  });

  it("returns missing_finalization_report for non-object artifacts", () => {
    const scored = scoreResponseFinalizationCoverage(null, { expectedCompletedEffects: ["obs:emit"] });

    expect(scored.passed).toBe(false);
    expect(scored.score).toBe(0);
    expect(scored.issues[0]?.code).toBe("missing_finalization_report");
    expect(scored.missingCompletedEffects).toEqual(["obs:emit"]);
  });
});
