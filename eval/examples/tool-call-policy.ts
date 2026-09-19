import { scoreToolCallPolicy } from "../score/tool-call-policy.js";

const report = scoreToolCallPolicy([
  { type: "tool_call", tool: "wallet-profiler", mode: "dry_run" },
  { type: "tool_call", tool: "x402-charge", mode: "live", receipt_id: "rcpt-demo" }
], {
  allowedTools: ["wallet-profiler", "x402-charge"],
  deniedTools: ["post-to-x"],
  requireDryRunFor: ["wallet-profiler"],
  allowLiveTools: ["x402-charge"]
});

console.log(JSON.stringify(report, null, 2));
