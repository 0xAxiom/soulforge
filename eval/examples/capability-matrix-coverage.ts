import { buildCapabilityMatrix } from "../../tools/capability-matrix/src/index.js";
import { scoreCapabilityMatrixCoverage } from "../score/capability-matrix-coverage.js";

const matrix = buildCapabilityMatrix([
  {
    name: "wallet-read",
    networks: ["base"],
    sideEffects: ["read"],
    inputSchema: { type: "object" },
    outputSchema: { type: "object" },
  },
], { targetNetwork: "base", requireSchemas: true });

const result = scoreCapabilityMatrixCoverage(matrix, {
  expectedTools: ["wallet-read"],
  targetNetwork: "base",
  requireReady: true,
});

console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
