import { forecastBurnRate, formatBurnRate } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-alpha",
    session_id: "session-1",
    kind: "cost",
    name: "llm.call",
    ok: true,
    at: "2026-07-03T08:00:00.000Z",
    cost_usd: 0.12,
    tool: "research-agent",
    soul_version: "researcher@1.0.0",
  },
  {
    trace_id: "trace-alpha",
    session_id: "session-1",
    kind: "cost",
    name: "x402.payment",
    ok: true,
    at: "2026-07-03T09:00:00.000Z",
    cost_usd: 0.28,
    usdc_amount: "0.28",
    tool: "wallet-profiler",
    soul_version: "researcher@1.0.0",
  },
  {
    trace_id: "trace-old",
    session_id: "session-0",
    kind: "cost",
    name: "llm.call",
    ok: true,
    at: "2026-07-01T09:00:00.000Z",
    cost_usd: 0.4,
    tool: "research-agent",
    soul_version: "researcher@1.0.0",
  },
];

const report = forecastBurnRate(events, 2, {
  now: "2026-07-03T10:00:00.000Z",
  windowHours: 4,
});

console.log(formatBurnRate(report, "demo fixture"));
