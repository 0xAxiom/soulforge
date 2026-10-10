import { resolve } from "node:path";
import { formatWorkerContract, validateWorkerContract, validateWorkerDispatchPayload } from "../src/index.js";

const soulPath = resolve("souls/examples/role-specialist-soul.md");
const result = validateWorkerContract({ soulPath });

if (!result.ok) {
  console.error(result.error);
  process.exitCode = 1;
} else {
  console.log(formatWorkerContract(result.contract));
  const payloadReport = validateWorkerDispatchPayload(result.contract, {
    task_id: "demo-dispatch-1",
    topic: "x402 receipt replayability",
    depth: "deep",
    output_format: "bullets",
  });
  console.log(`payload_ready=${String(payloadReport.passed)} issues=${String(payloadReport.issues.length)}`);
}
