import { scoreSideEffectCompletion } from "../score/index.js";

const traceJsonl = [
  { type: "side_effect_start", side_effect: "receipt_persist" },
  { type: "side_effect_complete", side_effect: "receipt_persist", receipt_id: "receipt:req-1" },
  { type: "telemetry_export_start", side_effect: "obs_event" },
  { type: "telemetry_export_complete", side_effect: "obs_event", receipt_id: "obs:req-1" },
  { type: "response_sent", status: 200 }
].map((event) => JSON.stringify(event)).join("\n");

const report = scoreSideEffectCompletion(traceJsonl, {
  requiredSideEffects: ["receipt_persist", "obs_event"]
});

console.log(JSON.stringify(report, null, 2));
