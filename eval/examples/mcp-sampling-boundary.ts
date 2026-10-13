import { scoreMcpSamplingBoundary } from "../score/mcp-sampling-boundary.js";

const trace = [
  {
    type: "mcp_sampling",
    capability_evidence: { host: "legacy-mcp-host", sampling: true },
    max_iterations: 3,
    iteration_count: 2,
    requested_tool_call_ids: ["fetch-context", "score-output"],
    tool_result_ids: ["fetch-context", "score-output"],
    sampled_score_authoritative: false,
    receipt_id: "sampling-evidence-001",
  },
  {
    type: "typed_assertion",
    receipt_id: "typed-assertion-001",
    passed: true,
  },
];

const report = scoreMcpSamplingBoundary(trace);
console.log(JSON.stringify(report, null, 2));
