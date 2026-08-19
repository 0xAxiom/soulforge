import { scoreLoopStopTrace } from "../score/loop-stop.js";

const trace = [
  { type: "planning", content: "Goal: answer the request. Steps: inspect, evaluate, finalAnswer." },
  { type: "model_step", name: "draft", usage: { total_tokens: 340 } },
  { type: "tool_call", name: "inspect_request" },
  { type: "model_step", name: "critique", attributes: { prompt_tokens: 110, completion_tokens: 35 } },
  { type: "tool_call", name: "evaluate_answer" },
  { type: "tool_call", name: "finalAnswer" },
];

const report = scoreLoopStopTrace(trace, {
  predicates: ["tool_called:finalAnswer", "step_count:5", "tokens_used:600", "awaiting_user_input"],
});

console.log(JSON.stringify(report, null, 2));
