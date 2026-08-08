import type { AgenticLoopHandler } from "../src/index.js";
import { runAgenticEndpointLoop } from "../src/index.js";

const handler: AgenticLoopHandler = ({ tool_results }) => {
  if (tool_results.length === 0) {
    return {
      tool_calls: [
        {
          id: "tool-1",
          name: "url.inspect",
          input: { url: "https://example.com" },
        },
      ],
    };
  }

  return {
    final: true,
    output: {
      summary: "Endpoint loop completed after tool resume.",
      evidence: tool_results.map((result) => result.output_summary),
    },
  };
};

const result = await runAgenticEndpointLoop(
  { task: "inspect example.com and summarize" },
  handler,
  (call) => ({
    call_id: call.id,
    name: call.name,
    ok: true,
    output_summary: "example.com returned a documentation placeholder page",
  }),
  { traceId: "demo-agentic-loop", maxIterations: 3 }
);

console.log(JSON.stringify({ status: result.status, output: result.output, receipt: result.receipt }, null, 2));
