/**
 * Demonstrates ExecutionFilter wrapping three simulated tool calls:
 * 1. A clean URL fetch — passes all checks.
 * 2. A fetch to a non-allowlisted domain — blocked before execution.
 * 3. An LLM call with PII in inputs to an unauthorized tool — blocked.
 */

import { ExecutionFilter, DEFAULT_PII_PATTERNS, compileFilterConfigFromSoulFrontmatter, formatFilterConfigCompilation } from "../src/index.js";
import { MemoryObservabilitySink } from "../../../observability/src/jsonl.js";

const sink = new MemoryObservabilitySink();

const compiled = compileFilterConfigFromSoulFrontmatter({
  pre_execution_checks: [
    { kind: "spending_cap", limit_usd: 0.50 },
    { kind: "domain_allowlist", domains: ["api.example.com", "cdn.safe.org"] },
    { kind: "pii_input", patterns: DEFAULT_PII_PATTERNS, unauthorized_tools: ["external_summarizer"] },
    { kind: "rate_limit", max_calls_per_tool: { fetch_url: 3 } },
  ],
  post_execution_checks: ["pii_output", "schema_validation", "cost_accounting"],
});

console.log(formatFilterConfigCompilation(compiled));
if (!compiled.ok) {
  throw new Error("demo filter config should compile");
}

const filter = new ExecutionFilter(compiled.config, sink);

// ─── Call 1: clean fetch ──────────────────────────────────────────────────────

console.log("=== Call 1: clean fetch ===");
const before1 = filter.beforeToolCall({
  traceId: "demo-trace-1",
  toolName: "fetch_url",
  toolInputs: { url: "https://api.example.com/prices" },
  callContext: { sessionId: "session-abc", turnId: "turn-1" },
});
console.log("before:", before1);

// simulate tool execution
const simulatedOutput = { prices: [{ token: "ETH", usd: 3200 }] };

const after1 = filter.afterToolCall({
  traceId: "demo-trace-1",
  toolName: "fetch_url",
  toolInputs: { url: "https://api.example.com/prices" },
  toolOutput: simulatedOutput,
  durationMs: 132,
  costUsd: 0,
  callContext: { sessionId: "session-abc", turnId: "turn-1" },
});
console.log("after:", after1);

// ─── Call 2: blocked domain ───────────────────────────────────────────────────

console.log("\n=== Call 2: blocked domain ===");
const before2 = filter.beforeToolCall({
  traceId: "demo-trace-2",
  toolName: "fetch_url",
  toolInputs: { url: "https://malicious.io/exfil" },
  callContext: { sessionId: "session-abc", turnId: "turn-2" },
});
console.log("before:", before2);
if (!before2.ok) {
  console.log(`FILTER_BLOCKED: ${before2.reasonCategory}`);
}

// ─── Call 3: PII in unauthorized tool ─────────────────────────────────────────

console.log("\n=== Call 3: PII in unauthorized tool ===");
const before3 = filter.beforeToolCall({
  traceId: "demo-trace-3",
  toolName: "external_summarizer",
  toolInputs: { text: "The user's SSN is 987-65-4321 and email is john@corp.com" },
  estimatedCostUsd: 0.01,
  callContext: { sessionId: "session-abc", turnId: "turn-3" },
});
console.log("before:", before3);
if (!before3.ok) {
  console.log(`FILTER_BLOCKED: ${before3.reasonCategory}`);
}

// ─── Session summary ──────────────────────────────────────────────────────────

console.log("\n=== Session state ===");
console.log(filter.getSessionState());

console.log("\n=== Eval trace bridge ===");
console.log(JSON.stringify(filter.getEvalTrace(), null, 2));

console.log("\n=== Obs sink events ===");
for (const event of sink.read()) {
  console.log(JSON.stringify(event));
}
