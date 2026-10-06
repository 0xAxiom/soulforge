import { draftScratchpadPlan } from "../src/index.js";

const result = draftScratchpadPlan({
  goal: "Answer a user-visible endpoint health question with receipts.",
  knownFacts: [
    "Endpoint status claims require local execution or live fetch evidence.",
    "Privacy hold forbids public repo links in user-facing output.",
  ],
  subgoals: [
    { id: "inspect", goal: "Read the contract fields that define a valid endpoint response." },
    { id: "verify", goal: "Run the smallest executable check and keep the receipt." },
    { id: "report", goal: "Return only claims backed by the receipt." },
  ],
  actions: [
    {
      id: "a1",
      subgoalId: "inspect",
      description: "Read the endpoint contract and module README.",
      toolName: "read_file",
      reason: "The contract defines which response fields can be asserted later.",
      reads: ["endpoints/src/contracts.ts", "endpoints/README.md"],
      writes: ["contract-summary"],
    },
    {
      id: "a2",
      subgoalId: "verify",
      description: "Run the endpoint's targeted test command.",
      toolName: "terminal",
      reason: "A passing executable check is the receipt for the status claim.",
      reads: ["contract-summary"],
      writes: ["test-receipt"],
    },
    {
      id: "a3",
      subgoalId: "report",
      description: "Summarize the verified result and cite the command that passed.",
      reason: "The response should expose the receipt, not the private scratchpad.",
      reads: ["test-receipt"],
    },
  ],
  fallback: "If the check fails, report the failing command and stop instead of claiming health.",
});

if (!result.ok || result.plan === null) {
  console.error(JSON.stringify(result.issues, null, 2));
  process.exit(1);
}

console.log(result.plan.promptBlock);
