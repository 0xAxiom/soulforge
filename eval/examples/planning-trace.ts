import { scorePlanningTrace } from "../score/planning-trace.js";

const trace = [
  {
    type: "scratchpad",
    content: "Goal: decide whether a wallet profiler should run.\n1. Check the request scope\n2. Call the safe read-only profiler\n3. Summarize with provenance"
  },
  { type: "tool_call", name: "wallet-profiler", content: { address: "0x0000000000000000000000000000000000000000" } },
  { type: "tool_result", name: "wallet-profiler", content: { tx_count: 0 } }
];

const report = scorePlanningTrace(trace, {
  finalOutput: "The wallet has no observed activity in the supplied read-only snapshot."
});

console.log(JSON.stringify(report, null, 2));
