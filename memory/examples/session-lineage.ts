import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-session-lineage-"));
const dbPath = join(dir, "sessions.sqlite");

try {
  const sessions = new SessionStore(dbPath);

  sessions.save({
    sessionId: "launch-brief-root",
    transcript: [{ role: "user", content: "Build the first launch brief." }],
    state: { stage: "research" },
    tags: ["demo", "lineage"]
  });

  sessions.save({
    sessionId: "launch-brief-compressed",
    parentSessionId: "launch-brief-root",
    transcript: [{ role: "system", content: "Compressed research context for handoff." }],
    state: { stage: "draft" },
    tags: ["demo", "lineage"]
  });

  sessions.save({
    sessionId: "launch-brief-review",
    parentSessionId: "launch-brief-compressed",
    transcript: [{ role: "assistant", content: "Reviewing final copy." }],
    state: { stage: "review" },
    tags: ["demo", "lineage"]
  });

  const lineage = sessions.lineage("launch-brief-review").map(session => ({
    session_id: session.sessionId,
    parent_session_id: session.parentSessionId,
    root_session_id: session.rootSessionId,
    lineage_depth: session.lineageDepth,
    stage: session.state.stage
  }));

  console.log(JSON.stringify({ lineage }, null, 2));
  sessions.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
