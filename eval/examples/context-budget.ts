import { scoreContextBudget } from "../score/index.js";

const trace = [
  {
    type: "memory_context",
    context_tokens: 420,
    max_context_tokens: 1200,
    context: [
      { source: "memory:project", excerpt: "Ship working code with receipts." },
      { source: "memory:preference", excerpt: "Keep the briefing compact." }
    ]
  },
  {
    type: "context_compress",
    context_tokens: 300,
    max_context_tokens: 1200,
    compressed: true,
    receipt_id: "ctx-compress-demo-1"
  }
];

const report = scoreContextBudget(trace);
console.log(JSON.stringify(report, null, 2));
