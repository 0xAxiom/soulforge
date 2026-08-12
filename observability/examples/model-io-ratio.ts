import { buildModelIORatioReport, formatModelIORatioReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-balanced",
    session_id: "session-prod",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-12T12:00:00.000Z",
    upstream: "openai",
    cost_usd: 0.018,
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: 2_000,
      cached_input_tokens: 1_000,
      completion_tokens: 400,
      reasoning_tokens: 100
    }
  },
  {
    trace_id: "trace-paid-silent",
    session_id: "session-prod",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: false,
    at: "2026-08-12T12:01:00.000Z",
    upstream: "openai",
    cost_usd: 0.014,
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: 4_000,
      cached_input_tokens: 500,
      completion_tokens: 0,
      reasoning_tokens: 0
    }
  },
  {
    trace_id: "trace-local-low-output",
    session_id: "session-lab",
    turn_id: "turn-1",
    kind: "latency",
    name: "model.call",
    ok: true,
    at: "2026-08-12T12:02:00.000Z",
    upstream: "local",
    cost_usd: 0,
    attributes: {
      provider: "llama.cpp",
      model: "qwen3-coder-local",
      prompt_tokens: 1_500,
      cached_input_tokens: 0,
      completion_tokens: 40,
      reasoning_tokens: 10
    }
  },
  {
    trace_id: "trace-malformed",
    session_id: "session-lab",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-12T12:03:00.000Z",
    upstream: "router",
    cost_usd: 0.004,
    attributes: {
      provider: "router",
      model: "unknown-router-model",
      prompt_tokens: "redacted provider field",
      cached_input_tokens: 50,
      completion_tokens: 10,
      reasoning_tokens: 0
    }
  }
];

const byModel = buildModelIORatioReport(events, { dimension: "model", lowOutputToInputRatio: 0.05 });
console.log(formatModelIORatioReport(byModel, "static demo by model"));

console.log("\n---\n");

const bySession = buildModelIORatioReport(events, { dimension: "session_id", lowOutputToInputRatio: 0.05 });
console.log(formatModelIORatioReport(bySession, "static demo by session"));
