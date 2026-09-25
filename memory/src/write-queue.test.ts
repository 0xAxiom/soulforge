import { describe, expect, it } from "vitest";
import { MemoryWriteQueue } from "./write-queue.js";

describe("MemoryWriteQueue", () => {
  it("returns queued receipts immediately and drains writes later", async () => {
    const writes: string[] = [];
    const queue = new MemoryWriteQueue<string, { stored: string }>({
      idFactory: sequenceIds("job"),
      now: sequenceClock("2026-06-01T00:00:00.000Z"),
      writer: (input) => {
        writes.push(input);
        return { stored: input };
      }
    });

    const queued = queue.enqueue("remember the x402 cap", { traceId: "trace-1", sessionId: "session-1" });

    expect(queued).toMatchObject({
      receipt_type: "memory_write_queue_receipt",
      job_id: "job-1",
      status: "queued",
      trace_id: "trace-1",
      session_id: "session-1"
    });
    expect(writes).toEqual([]);
    expect(queue.pendingCount()).toBe(1);

    const report = await queue.drain();

    expect(writes).toEqual(["remember the x402 cap"]);
    expect(report.queued).toBe(1);
    expect(report.written).toBe(1);
    expect(report.failed).toBe(0);
    expect(report.receipts[0]).toMatchObject({
      job_id: "job-1",
      status: "written",
      result: { stored: "remember the x402 cap" }
    });
    expect(queue.pendingCount()).toBe(0);
  });

  it("records writer failures as receipts without dropping later writes", async () => {
    const queue = new MemoryWriteQueue<string, string>({
      idFactory: sequenceIds("write"),
      now: sequenceClock("2026-06-01T00:00:00.000Z"),
      writer: (input) => {
        if (input === "bad") throw new Error("disk full");
        return `ok:${input}`;
      }
    });

    queue.enqueue("bad");
    queue.enqueue("good");

    const report = await queue.drain();

    expect(report.queued).toBe(2);
    expect(report.failed).toBe(1);
    expect(report.written).toBe(1);
    expect(report.receipts.map((receipt) => receipt.status)).toEqual(["failed", "written"]);
    expect(report.receipts[0]?.error).toBe("disk full");
    expect(report.receipts[1]?.result).toBe("ok:good");
  });

  it("rejects duplicate job ids before enqueueing ambiguous writes", () => {
    const queue = new MemoryWriteQueue<string>({
      writer: () => undefined,
      idFactory: () => "fixed-job"
    });

    queue.enqueue("first");
    expect(() => queue.enqueue("second")).toThrow(/already exists/);
    expect(queue.pendingCount()).toBe(1);
  });
});

function sequenceIds(prefix: string): () => string {
  let count = 0;
  return () => `${prefix}-${++count}`;
}

function sequenceClock(startIso: string): () => Date {
  let current = new Date(startIso).getTime();
  return () => {
    const value = new Date(current);
    current += 1000;
    return value;
  };
}
