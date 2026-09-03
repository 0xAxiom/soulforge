import { scoreScratchpadActionAlignment } from "../score/scratchpad-action-alignment.js";

const trace = [
  {
    type: "scratchpad",
    content: "Goal: decide which agent tool should run before answering.\n1. Call wallet-profiler for a read-only wallet digest.\n2. Summarize only the fields returned by the tool."
  },
  { type: "tool_call", tool: "wallet-profiler", name: "wallet-profiler", content: { address: "0x0000000000000000000000000000000000000000" } },
  { type: "tool_result", tool: "wallet-profiler", content: { tx_count: 0 } }
];

const report = scoreScratchpadActionAlignment(trace, {
  allowedTools: ["wallet-profiler", "registry-scanner"],
  expectedFirstTool: "wallet-profiler",
  finalOutput: "The read-only snapshot has no observed wallet activity."
});

console.log(JSON.stringify(report, null, 2));
