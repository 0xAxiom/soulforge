import { buildCostPerSuccessReport, formatCostPerSuccessReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-demo-1",
    session_id: "session-demo",
    kind: "cost",
    name: "model.cost",
    tool: "draft-agent",
    ok: true,
    at: "2026-08-23T19:00:00.000Z",
    cost_usd: 0.08
  },
  {
    trace_id: "trace-demo-1",
    session_id: "session-demo",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "draft-agent",
    ok: false,
    at: "2026-08-23T19:00:01.000Z"
  },
  {
    trace_id: "trace-demo-2",
    session_id: "session-demo",
    kind: "cost",
    name: "model.cost",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-23T19:01:00.000Z",
    cost_usd: 0.03
  },
  {
    trace_id: "trace-demo-2",
    session_id: "session-demo",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-23T19:01:01.000Z"
  },
  {
    trace_id: "trace-demo-3",
    session_id: "session-demo",
    kind: "receipt",
    name: "receipt.persisted",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-23T19:01:02.000Z"
  }
];

const report = buildCostPerSuccessReport(events, { dimension: "tool" });
console.log(formatCostPerSuccessReport(report, "static demo"));
