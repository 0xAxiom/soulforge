import { buildModelUsageReport, formatModelUsageReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-openai",
    session_id: "session-prod",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-09T12:00:00.000Z",
    upstream: "openai",
    cost_usd: 0.01825,
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: 1800,
      completion_tokens: 420,
      reasoning_tokens: 260,
      cached_input_tokens: 1200
    }
  },
  {
    trace_id: "trace-local",
    session_id: "session-lab",
    turn_id: "turn-1",
    kind: "latency",
    name: "model.call",
    ok: true,
    at: "2026-08-09T12:01:00.000Z",
    upstream: "local",
    attributes: {
      provider: "llama.cpp",
      model: "qwen3-coder-local",
      prompt_tokens: 900,
      completion_tokens: 180
    }
  },
  {
    trace_id: "trace-bad-clock",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-09T12:02:00.000Z",
    cost_usd: 0.0002,
    attributes: {
      provider: "unknown-provider",
      prompt_tokens: "not-a-number"
    }
  }
];

const byModel = buildModelUsageReport(events, { dimension: "model", limit: 5 });
console.log(formatModelUsageReport(byModel, "static demo by model"));

console.log("\n---\n");

const byProvider = buildModelUsageReport(events, { dimension: "upstream" });
console.log(formatModelUsageReport(byProvider, "static demo by upstream"));
