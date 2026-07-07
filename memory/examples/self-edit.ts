import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LongTermMemoryStore, executeSelfEditMemoryTool } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-self-edit-demo-"));
const store = new LongTermMemoryStore(join(dir, "long-term.sqlite"));

try {
  const receipt = executeSelfEditMemoryTool(
    {
      action: "long_term_put",
      key: "preference:voice",
      value: {
        style: "direct",
        avoid: ["performative apology", "hidden state mutation"]
      },
      tags: ["preference", "profile"],
      reason: "The user explicitly described a stable communication preference.",
      traceId: "demo-trace-001",
      sessionId: "demo-session-001",
      turnId: "turn-3"
    },
    {
      longTerm: store,
      policy: {
        allowedNamespaces: ["default"],
        allowedKeyPrefixes: ["preference:", "commitment:"],
        requiredTags: ["profile"]
      },
      now: () => new Date("2026-07-06T12:00:00.000Z")
    }
  );

  console.log(JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(store.get("preference:voice")?.value, null, 2));
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}
