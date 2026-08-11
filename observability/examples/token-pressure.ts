import { buildTokenPressureReport, formatTokenPressureReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-large-window",
    session_id: "session-prod",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-10T12:00:00.000Z",
    upstream: "openai",
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: 92_000,
      max_output_tokens: 8_000,
      context_window_tokens: 128_000
    }
  },
  {
    trace_id: "trace-near-cap",
    session_id: "session-prod",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-10T12:01:00.000Z",
    upstream: "openai",
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: 116_000,
      max_output_tokens: 8_000,
      context_window_tokens: 128_000
    }
  },
  {
    trace_id: "trace-local",
    session_id: "session-lab",
    turn_id: "turn-1",
    kind: "latency",
    name: "model.call",
    ok: true,
    at: "2026-08-10T12:02:00.000Z",
    upstream: "local",
    attributes: {
      provider: "llama.cpp",
      model: "qwen3-coder-local",
      prompt_tokens: 14_000,
      max_output_tokens: 2_000,
      context_window_tokens: 32_000
    }
  },
  {
    trace_id: "trace-provider-default",
    session_id: "session-lab",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-10T12:03:00.000Z",
    upstream: "router",
    attributes: {
      provider: "router",
      model: "unknown-router-model",
      prompt_tokens: 8_000,
      max_output_tokens: 1_000
    }
  }
];

const byModel = buildTokenPressureReport(events, {
  dimension: "model",
  warnAtRatio: 0.85,
  defaultContextWindowTokens: 16_000
});
console.log(formatTokenPressureReport(byModel, "static demo by model"));

console.log("\n---\n");

const bySession = buildTokenPressureReport(events, {
  dimension: "session_id",
  warnAtRatio: 0.85,
  defaultContextWindowTokens: 16_000
});
console.log(formatTokenPressureReport(bySession, "static demo by session"));
