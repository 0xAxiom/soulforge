import { buildModelStopReasonReport, formatModelStopReasonReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-draft",
    session_id: "session-a",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-12T19:00:00.000Z",
    cost_usd: 0.018,
    attributes: {
      model: "writer-large",
      provider: "gateway-a",
      finish_reason: "length",
      completion_tokens: 1_024,
      max_output_tokens: 1_024
    }
  },
  {
    trace_id: "trace-plan",
    session_id: "session-a",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-12T19:01:00.000Z",
    cost_usd: 0.004,
    attributes: {
      model: "router-small",
      provider: "gateway-a",
      finish_reason: "tool_calls",
      completion_tokens: 0,
      max_output_tokens: 256
    }
  },
  {
    trace_id: "trace-safe",
    session_id: "session-b",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-12T19:02:00.000Z",
    cost_usd: 0.002,
    attributes: {
      model: "safety-small",
      stop_reason: "content-filter",
      completion_tokens: 0,
      max_output_tokens: 128
    }
  }
];

const byModel = buildModelStopReasonReport(events, { dimension: "model" });
console.log(formatModelStopReasonReport(byModel, "by model"));
console.log("\n---\n");

const bySession = buildModelStopReasonReport(events, { dimension: "session_id" });
console.log(formatModelStopReasonReport(bySession, "by session"));
