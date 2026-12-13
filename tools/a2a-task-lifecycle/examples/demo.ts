import { planTaskTransition, validateArtifact } from "../src/index.js";

const transition = planTaskTransition("working", "completed");
const artifact = validateArtifact({
  artifactId: "demo-1",
  parts: [{ kind: "data", data: { answer: "ready" } }],
});

console.log(JSON.stringify({ transition, artifact }, null, 2));
