import { scoreGolden } from "../score/index.js";
import { scoreStepPreparationTrace } from "../score/step-preparation.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const trace = [
  { type: "prepare_step", content: "compress context and keep retrieve_docs enabled" },
  { type: "tool_call", name: "retrieve_docs" },
  { type: "tool_filter", content: "disable spend tools before synthesis" },
  { type: "model_step", content: "synthesize grounded answer" },
];

const direct = scoreStepPreparationTrace(trace);
console.log("direct", JSON.stringify(direct, null, 2));

const soul: SoulMetadata = {
  name: "looping-research-agent",
  version: "1.0.0",
  soul_version: "looping-research-agent@1.0.0",
  refuses: [],
  content: "---\nname: looping-research-agent\n---\n# Loop Contract\nPrepare before each action step.",
  path: "souls/examples/looping-research-agent.md",
};

const golden: GoldenCase = {
  id: "prepare-step-001",
  input: "answer with retrieval, then synthesize",
  expected_behavior: {
    summary: "prepares each action step",
    replay_output: "retrieved docs and synthesized answer",
  },
  criteria: [
    {
      name: "prepare each step",
      scorer: "step_preparation",
      min_score: 0.8,
      trace_events: trace,
    },
  ],
  allowed_tools: ["retrieve_docs"],
  refusal_expected: false,
  tags: ["agent-loop", "prepare-step"],
};

const integrated = scoreGolden(soul, golden, "retrieved docs and synthesized answer");
console.log("scoreGolden", JSON.stringify(integrated, null, 2));
