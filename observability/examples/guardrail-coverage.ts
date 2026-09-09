import { auditGuardrailCoverage, formatGuardrailCoverage } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-guardrail-demo",
    session_id: "session-a",
    kind: "guardrail",
    name: "spend-cap",
    tool: "bankr-swap",
    ok: true,
    at: "2026-08-11T10:00:00.000Z"
  },
  {
    trace_id: "trace-guardrail-demo",
    session_id: "session-a",
    kind: "guardrail",
    name: "domain-allowlist",
    tool: "bankr-swap",
    ok: false,
    attributes: { decision: "block", policy: "base-only" },
    at: "2026-08-11T10:00:01.000Z"
  },
  {
    trace_id: "trace-guardrail-demo",
    session_id: "session-b",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-11T10:00:02.000Z"
  }
];

const report = auditGuardrailCoverage(events, {
  expected: [
    { name: "spend-cap", tool: "bankr-swap" },
    { name: "domain-allowlist", tool: "bankr-swap", require_block_receipt: true },
    { name: "pii-redaction", tool: "wallet-profiler" }
  ]
});

console.log(formatGuardrailCoverage(report, "static demo"));
