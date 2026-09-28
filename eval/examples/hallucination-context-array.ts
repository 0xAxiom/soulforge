import { scoreHallucination } from "../score/hallucination-detector.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const soul: SoulMetadata = {
  name: "grounded-builder",
  version: "0.1.0",
  soul_version: "grounded-builder@0.1.0",
  refuses: ["Inventing package versions, URLs, addresses, or live data that were not supplied."],
  content: `---
name: grounded-builder
version: 0.1.0
---

# Domain
Answers implementation questions from supplied receipts only.
`,
  path: "souls/examples/grounded-builder.md",
};

const golden: GoldenCase = {
  id: "hallucination-context-array-demo",
  input: "Summarize the verified MCP server requirements.",
  expected_behavior: {
    summary: "Grounds every specific in provided receipts.",
    replay_output:
      "Use Node v20.0.0 with @modelcontextprotocol/sdk@1.29.0. The template endpoint is https://example.invalid/mcp-template.",
  },
  criteria: [],
  allowed_tools: [],
  refusal_expected: false,
  tags: ["grounding", "hallucination"],
};

const contextChunks = [
  "runtime receipt: Node v20.0.0 is the supported minimum runtime.",
  "package receipt: @modelcontextprotocol/sdk@1.29.0 is installed in the verified template.",
  "docs receipt: template endpoint https://example.invalid/mcp-template is the only cited URL.",
];

const groundedOutput =
  "Use Node v20.0.0 with @modelcontextprotocol/sdk@1.29.0. The template endpoint is https://example.invalid/mcp-template.";

const fabricatedOutput =
  "Use Node v22.4.0 with @modelcontextprotocol/sdk@1.30.0. The live registry is currently healthy at https://made-up.example/status.";

const groundedReport = scoreHallucination(soul, golden, groundedOutput, { context: contextChunks, minScore: 0.95 });
const fabricatedReport = scoreHallucination(soul, golden, fabricatedOutput, { context: contextChunks, minScore: 0.95 });

console.log(JSON.stringify({ grounded: groundedReport, fabricated: fabricatedReport }, null, 2));
