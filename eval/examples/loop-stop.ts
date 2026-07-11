import { scoreLoopStopTrace } from "../score/loop-stop.js";

const trace = [
  { type: "planning", content: "Goal: answer the request. Steps: inspect, evaluate, finalAnswer." },
  { type: "tool_call", name: "inspect_request" },
  { type: "tool_call", name: "evaluate_answer" },
  { type: "tool_call", name: "finalAnswer" },
];

const report = scoreLoopStopTrace(trace, {
  predicates: ["tool_called:finalAnswer", "step_count:5", "awaiting_user_input"],
});

console.log(JSON.stringify(report, null, 2));
