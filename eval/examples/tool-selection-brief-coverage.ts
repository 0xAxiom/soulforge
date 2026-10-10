import { scoreToolSelectionBriefCoverage } from "../score/tool-selection-brief-coverage.js";

const report = scoreToolSelectionBriefCoverage({
  candidates: [
    {
      tool: "knowledge-retriever",
      reason: "Grounds the answer in the maintained corpus before generation.",
      side_effect_class: "read_only",
      schema_readiness: { status: "ready", input_schema: "KnowledgeQuery" },
    },
    {
      tool: "x402-charge",
      reason: "Only relevant after the caller selects a paid endpoint.",
      side_effect_class: "economic",
      dry_run_default: true,
      schema_readiness: { status: "partial", issues: ["missing payment header"] },
    },
  ],
}, {
  expectedTools: [
    { tool: "knowledge-retriever", requireReady: true, allowedSideEffectClasses: ["read_only"] },
    "x402-charge",
  ],
});

console.log(JSON.stringify(report, null, 2));
