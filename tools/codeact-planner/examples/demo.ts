import { compileCodeActProgram, formatCodeActProgram } from "../src/index.js";

const program = compileCodeActProgram({
  id: "wallet_digest_codeact",
  description: "Collapse a deterministic wallet-digest workflow into one executable tool program.",
  tools: [
    { name: "profile_wallet", description: "Read wallet activity", sideEffect: "read" },
    { name: "rank_counterparties", description: "Rank sampled counterparties", sideEffect: "none" },
    { name: "stage_operator_report", description: "Stage an operator report", sideEffect: "publish" },
  ],
  steps: [
    {
      id: "profile",
      tool: "profile_wallet",
      goal: "Read chain activity for the wallet",
      input: { address: "0x0000000000000000000000000000000000000000", network: "base" },
      writes: ["wallet_profile"],
    },
    {
      id: "rank_flows",
      tool: "rank_counterparties",
      goal: "Summarize counterparties from the sampled profile",
      reads: ["wallet_profile"],
      input: { limit: 5 },
      writes: ["counterparty_rankings"],
    },
    {
      id: "stage_report",
      tool: "stage_operator_report",
      goal: "Prepare a report artifact without publishing it",
      reads: ["counterparty_rankings"],
      input: { destination: "telegram", dry_run: true },
      writes: ["report_receipt"],
    },
  ],
});

console.log(formatCodeActProgram(program));
console.log("\n--- generated program ---");
console.log(program.script);
