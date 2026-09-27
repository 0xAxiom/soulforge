import { scoreExpectedToolCallCoverage } from "../score/expected-tool-call-coverage.js";

const report = scoreExpectedToolCallCoverage([
  { trace_id: "agent-onboarding", kind: "tool_call", name: "registry-scanner", args: { task: "discover paid endpoints" } },
  { trace_id: "agent-onboarding", kind: "tool_call", name: "wallet-profiler", args: { address: "0xabc" } },
  { trace_id: "agent-onboarding", kind: "receipt", name: "wallet-profiler.receipt" }
], {
  expectedTools: [
    { tool: "registry-scanner", minCalls: 1, maxCalls: 1 },
    { tool: "wallet-profiler", minCalls: 1 }
  ],
  allowUnexpectedTools: false
});

console.log(JSON.stringify(report, null, 2));
