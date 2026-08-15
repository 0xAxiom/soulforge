import { BatchingSinkProcessor, MemoryObservabilitySink, ProcessedObservabilitySink } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const primary = new MemoryObservabilitySink();
const exportedBatches: ObservationEvent[][] = [];
const exporter = new BatchingSinkProcessor((events) => {
  exportedBatches.push([...events]);
}, { maxBatchSize: 2 });

const sink = new ProcessedObservabilitySink(primary, [exporter], {
  processorFailureMode: "throw"
});

sink.emit({
  trace_id: "trace-processor-demo",
  session_id: "session-a",
  turn_id: "turn-1",
  kind: "tool_call",
  name: "registry-scanner.scan",
  ok: true,
  at: "2026-08-14T14:00:00.000Z",
  tool: "registry-scanner"
});

sink.emit({
  trace_id: "trace-processor-demo",
  session_id: "session-a",
  turn_id: "turn-1",
  kind: "latency",
  name: "registry-scanner.scan",
  ok: true,
  at: "2026-08-14T14:00:00.120Z",
  duration_ms: 120,
  tool: "registry-scanner"
});

sink.emit({
  trace_id: "trace-processor-demo",
  session_id: "session-a",
  turn_id: "turn-1",
  kind: "receipt",
  name: "registry-scanner.receipt",
  ok: true,
  at: "2026-08-14T14:00:00.140Z",
  tool: "registry-scanner",
  attributes: {
    receipt_id: "receipt-demo-1",
    destination: "custom-exporter"
  }
});

sink.flush();

console.log(JSON.stringify({
  primary_event_count: primary.read().length,
  exported_batch_sizes: exportedBatches.map((batch) => batch.length),
  processor_error_count: sink.errors().length
}, null, 2));
