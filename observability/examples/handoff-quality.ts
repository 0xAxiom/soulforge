import { buildHandoffQualityReport, formatHandoffQualityReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-handoff-demo-1",
    session_id: "session-demo",
    kind: "handoff",
    name: "router.handoff",
    ok: true,
    at: "2026-08-24T02:00:00.000Z",
    cost_usd: 0.01,
    attributes: {
      source_agent: "dispatcher",
      target_agent: "researcher",
      briefing_hash: "briefing-sha256-a",
      handoff_receipt_id: "handoff-receipt-a"
    }
  },
  {
    trace_id: "trace-handoff-demo-2",
    session_id: "session-demo",
    kind: "handoff",
    name: "router.handoff",
    ok: false,
    at: "2026-08-24T02:01:00.000Z",
    cost_usd: 0.02,
    attributes: {
      source_agent: "dispatcher",
      target_agent: "researcher",
      briefing_hash: "briefing-sha256-b"
    }
  },
  {
    trace_id: "trace-handoff-demo-3",
    session_id: "session-demo",
    kind: "handoff",
    name: "router.handoff",
    ok: true,
    at: "2026-08-24T02:02:00.000Z",
    attributes: {
      source_agent: "dispatcher",
      target_agent: "writer",
      briefing_hash: "briefing-sha256-c",
      response_hash: "response-sha256-c"
    }
  }
];

const report = buildHandoffQualityReport(events, { dimension: "route" });
console.log(formatHandoffQualityReport(report, "static demo"));
