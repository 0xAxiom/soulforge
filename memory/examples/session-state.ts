import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-session-state-"));
const dbPath = join(dir, "sessions.sqlite");

try {
  const sessions = new SessionStore(dbPath);

  sessions.save({
    sessionId: "demo-shared-state",
    transcript: [
      { role: "user", content: "Draft a launch brief with research and review specialists." },
      { role: "assistant", content: "Starting shared-state workflow." }
    ],
    state: {
      stage: "research",
      owner: "orchestrator",
      stale_claim: "remove-before-review"
    },
    tags: ["demo", "shared-state"],
    metadata: { soulVersion: "1.0.0" }
  });

  const receipt = sessions.writeState({
    sessionId: "demo-shared-state",
    set: {
      research_findings: ["x402 receipt verified before execution", "reviewer needs exact output hash"],
      draft_ready: true,
      stage: "review"
    },
    deleteKeys: ["stale_claim"],
    traceId: "trace-session-state-demo",
    turnId: "turn-3",
    reason: "research specialist wrote handoff state for reviewer"
  });

  const resumed = sessions.resume("demo-shared-state");
  console.log(JSON.stringify({ receipt, resumedState: resumed?.state }, null, 2));
  sessions.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
