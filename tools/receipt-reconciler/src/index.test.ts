import { describe, expect, it } from "vitest";
import { reconcileReceipts } from "./index.js";

describe("reconcileReceipts", () => {
  it("matches actions to receipts by receipt_id and reports missing actions", () => {
    const report = reconcileReceipts([
      { kind: "tool_call", name: "swap", receipt_id: "r1", ok: true },
      { kind: "receipt", name: "swap.receipt", receipt_id: "r1", ok: true },
      { kind: "tool_call", name: "stake", receipt_id: "r2", ok: true },
    ]);

    expect(report.matched).toEqual(["r1"]);
    expect(report.missingReceipts).toEqual(["r2"]);
    expect(report.orphanReceipts).toEqual([]);
    expect(report.duplicateReceiptIds).toEqual([]);
  });

  it("fails closed on duplicate receipts and orphan receipts", () => {
    const report = reconcileReceipts([
      { kind: "receipt", name: "a.receipt", receipt_id: "r1", ok: true },
      { kind: "receipt", name: "b.receipt", receipt_id: "r1", ok: true },
      { kind: "receipt", name: "orphan.receipt", receipt_id: "r9", ok: true },
      { kind: "tool_call", name: "a", receipt_id: "r1", ok: true },
    ]);

    expect(report.duplicateReceiptIds).toEqual(["r1"]);
    expect(report.orphanReceipts).toEqual(["r9"]);
    expect(report.valid).toBe(false);
  });

  it("reports conflicting success status for a matched pair", () => {
    const report = reconcileReceipts([
      { kind: "tool_call", name: "pay", receipt_id: "r1", ok: true },
      { kind: "receipt", name: "pay.receipt", receipt_id: "r1", ok: false },
    ]);

    expect(report.conflicts).toEqual(["r1"]);
    expect(report.valid).toBe(false);
  });
});
