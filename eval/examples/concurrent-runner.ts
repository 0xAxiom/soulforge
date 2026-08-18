import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { formatRunSummary, runEvalConcurrent } from "../src/runner.js";

const evalDir = mkdtempSync(join(tmpdir(), "soulforge-concurrent-eval-"));

try {
  const summary = await runEvalConcurrent({
    soulPath: "souls/examples/starter-soul.md",
    evalDir,
    tracePath: join(evalDir, "starter-concurrent.jsonl"),
    sessionId: "demo-concurrent-eval",
    concurrency: 3,
    useCache: false,
    outputResolver: async ({ golden }) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      return golden.expected_behavior.replay_output;
    }
  });

  console.log(formatRunSummary(summary));
  const firstTrace = readFileSync(summary.tracePath, "utf8").trim().split("\n")[0];
  console.log("");
  console.log(`first_trace_record=${firstTrace ?? "none"}`);
} finally {
  rmSync(evalDir, { recursive: true, force: true });
}
