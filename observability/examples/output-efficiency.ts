import { buildOutputEfficiencyReport, formatOutputEfficiencyReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-good-output",
    session_id: "session-prod",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-11T12:00:00.000Z",
    upstream: "openai",
    cost_usd: 0.018,
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      completion_tokens: 1_200,
      reasoning_tokens: 300
    }
  },
  {
    trace_id: "trace-silent-paid",
    session_id: "session-prod",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: false,
    at: "2026-08-11T12:01:00.000Z",
    upstream: "openai",
    cost_usd: 0.012,
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      completion_tokens: 0,
      reasoning_tokens: 0
    }
  },
  {
    trace_id: "trace-local",
    session_id: "session-lab",
    turn_id: "turn-1",
    kind: "latency",
    name: "model.call",
    ok: true,
    at: "2026-08-11T12:02:00.000Z",
    upstream: "local",
    cost_usd: 0,
    attributes: {
      provider: "llama.cpp",
      model: "qwen3-coder-local",
      completion_tokens: 900,
      reasoning_tokens: 0
    }
  },
  {
    trace_id: "trace-malformed",
    session_id: "session-lab",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-11T12:03:00.000Z",
    upstream: "router",
    cost_usd: 0.004,
    attributes: {
      provider: "router",
      model: "unknown-router-model",
      completion_tokens: "redacted provider field",
      reasoning_tokens: 100
    }
  }
];

const byModel = buildOutputEfficiencyReport(events, { dimension: "model" });
console.log(formatOutputEfficiencyReport(byModel, "static demo by model"));

console.log("\n---\n");

const bySession = buildOutputEfficiencyReport(events, { dimension: "session_id" });
console.log(formatOutputEfficiencyReport(bySession, "static demo by session"));
