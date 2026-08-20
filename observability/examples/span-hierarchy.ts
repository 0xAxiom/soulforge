import { auditSpanHierarchy, formatSpanHierarchy, type ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-openai-style",
    kind: "trace",
    name: "agent.run",
    ok: true,
    at: "2026-08-20T14:00:00.000Z",
    span_id: "span-trace"
  },
  {
    trace_id: "trace-openai-style",
    kind: "agent",
    name: "research-agent",
    ok: true,
    at: "2026-08-20T14:00:01.000Z",
    span_id: "span-agent",
    parent_span_id: "span-trace"
  },
  {
    trace_id: "trace-openai-style",
    kind: "generation",
    name: "model.generate",
    ok: true,
    at: "2026-08-20T14:00:02.000Z",
    span_id: "span-generation",
    parent_span_id: "span-agent",
    attributes: { model: "local-eval-model" }
  },
  {
    trace_id: "trace-openai-style",
    kind: "tool_call",
    name: "wallet_profiler.profile",
    ok: true,
    at: "2026-08-20T14:00:03.000Z",
    span_id: "span-tool",
    parent_span_id: "span-generation",
    tool: "wallet-profiler"
  }
];

const report = auditSpanHierarchy(events, { requireRootTraceSpan: true });
console.log(formatSpanHierarchy(report, "static span demo"));
