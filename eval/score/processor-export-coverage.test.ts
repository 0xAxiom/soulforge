import { describe, expect, it } from "vitest";
import { scoreProcessorExportCoverage } from "./processor-export-coverage.js";

describe("scoreProcessorExportCoverage", () => {
  it("passes when every expected exporter emits replayable batch receipts", () => {
    const report = scoreProcessorExportCoverage([
      { kind: "processor_export", exporter: "jsonl-file", status: "ok", batch_id: "batch-1", receipt_id: "rcpt-file-1", record_count: 3 },
      { kind: "processor_export", exporter: "dashboard", ok: true, batch_id: "batch-1", receipt_id: "rcpt-dash-1", records: [{ id: 1 }] }
    ], {
      expectedExporters: ["jsonl-file", "dashboard"]
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.export_event_count).toBe(2);
    expect(report.issues).toHaveLength(0);
  });

  it("fails closed for missing exporters and incomplete export receipts", () => {
    const report = scoreProcessorExportCoverage([
      { type: "processor.export", exporter: "jsonl-file", ok: true, batch_id: "batch-1" },
      { type: "processor.export", exporter: "webhook", status: "failed", batch_id: "batch-2" }
    ], {
      expectedExporters: ["jsonl-file", { exporter: "dashboard", minBatches: 1 }]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_required_exporter");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_receipt");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_record_count");
    expect(report.issues.map((issue) => issue.code)).toContain("failed_export_without_error");
    expect(report.issues.map((issue) => issue.code)).toContain("unexpected_failed_export");
  });

  it("can allow expected exporter failures when failure receipts include error evidence", () => {
    const report = scoreProcessorExportCoverage([
      { event: "export", export_target: "webhook", status: "error", batchId: "batch-1", receiptId: "rcpt-1", record_count: 2, error_type: "network_timeout" },
      { event: "export", export_target: "webhook", status: "ok", batchId: "batch-2", receiptId: "rcpt-2", record_count: 2 }
    ], {
      expectedExporters: [{ exporter: "webhook", minBatches: 1, allowFailures: true }]
    });

    expect(report.passed).toBe(true);
    expect(report.signals[0]?.failed_batches).toBe(1);
  });

  it("accepts JSONL traces and reports malformed lines", () => {
    const jsonl = [
      JSON.stringify({ kind: "processor_export", exporter: "file", batch_id: "b1", receipt_id: "r1", record_count: 1 }),
      "not-json"
    ].join("\n");

    const report = scoreProcessorExportCoverage(jsonl, { expectedExporters: ["file"] });

    expect(report.passed).toBe(false);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("rejects invalid expected exporter declarations", () => {
    expect(() => scoreProcessorExportCoverage([], { expectedExporters: [] })).toThrow(/non-empty/);
    expect(() => scoreProcessorExportCoverage([], { expectedExporters: ["file", "file"] })).toThrow(/duplicated/);
    expect(() => scoreProcessorExportCoverage([], { expectedExporters: [{ exporter: "file", minBatches: 0 }] })).toThrow(/positive integer/);
  });
});
