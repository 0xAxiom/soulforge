import { scoreProcessorExportCoverage } from "../score/processor-export-coverage.js";

const report = scoreProcessorExportCoverage([
  { kind: "processor_export", exporter: "jsonl-file", status: "ok", batch_id: "batch-2026-09-29", receipt_id: "rcpt-file-1", record_count: 12 },
  { kind: "processor_export", exporter: "dashboard", status: "ok", batch_id: "batch-2026-09-29", receipt_id: "rcpt-dashboard-1", record_count: 12 }
], {
  expectedExporters: ["jsonl-file", "dashboard"]
});

console.log(JSON.stringify(report, null, 2));
