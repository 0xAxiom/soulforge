import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LongTermMemoryStore, MemoryWriteQueue } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-memory-write-queue-"));
const dbPath = join(dir, "long-term.sqlite");
mkdirSync(dir, { recursive: true });

try {
  const store = new LongTermMemoryStore(dbPath);
  const queue = new MemoryWriteQueue<
    { key: string; value: string; tags: string[] },
    { namespace: string; key: string }
  >({
    writer: (input) => {
      const record = store.put({
        namespace: "demo",
        key: input.key,
        value: { text: input.value },
        tags: input.tags,
        provenance: { reflection_version: "memory-write-queue-example" }
      });
      return { namespace: record.namespace, key: record.key };
    }
  });

  const queued = queue.enqueue(
    { key: "decision:payment", value: "Use x402 receipts before executing paid work.", tags: ["decision"] },
    { traceId: "trace-demo", sessionId: "session-demo" }
  );
  console.log("queued", queued);

  const drain = await queue.drain();
  console.log("drained", drain);
  console.log("records", store.list({ namespace: "demo" }).map((record) => ({ key: record.key, tags: record.tags })));

  store.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
