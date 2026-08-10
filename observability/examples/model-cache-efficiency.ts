import { buildModelCacheEfficiencyReport, formatModelCacheEfficiencyReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-openai",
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
      prompt_tokens: 3200,
      cached_input_tokens: 2400
    }
  },
  {
    trace_id: "trace-openai",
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
      prompt_tokens: 1800,
      cached_input_tokens: 0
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
      prompt_tokens: 1100,
      cached_input_tokens: 0
    }
  },
  {
    trace_id: "trace-bad-telemetry",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-10T12:03:00.000Z",
    upstream: "openai",
    attributes: {
      provider: "openai",
      model: "gpt-5.5",
      prompt_tokens: "opaque",
      cached_input_tokens: 25
    }
  }
];

const byModel = buildModelCacheEfficiencyReport(events, { dimension: "model", limit: 5 });
console.log(formatModelCacheEfficiencyReport(byModel, "static demo by model"));

console.log("\n---\n");

const byProvider = buildModelCacheEfficiencyReport(events, { dimension: "upstream" });
console.log(formatModelCacheEfficiencyReport(byProvider, "static demo by upstream"));
