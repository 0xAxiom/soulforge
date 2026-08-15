import { describe, expect, it } from "vitest";
import { MemoryObservabilitySink } from "./jsonl.js";
import { BatchingSinkProcessor, ProcessedObservabilitySink, type SinkProcessor } from "./sink-processor.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-1",
    kind: "tool_call",
    name: "wallet-profiler.profile",
    ok: true,
    at: "2026-08-14T14:00:00.000Z",
    ...overrides
  };
}

describe("ProcessedObservabilitySink", () => {
  it("writes the primary sink and forwards events to processors", () => {
    const primary = new MemoryObservabilitySink();
    const seen: ObservationEvent[] = [];
    const processor: SinkProcessor = {
      onEvent(observation) {
        seen.push(observation);
      },
      flush() {}
    };

    const sink = new ProcessedObservabilitySink(primary, [processor]);
    const observation = event({ name: "agent.turn" });
    sink.emit(observation);

    expect(primary.read()).toEqual([observation]);
    expect(seen).toEqual([observation]);
  });

  it("flushes batching processors deterministically", () => {
    const exported: ObservationEvent[][] = [];
    const processor = new BatchingSinkProcessor((batch) => {
      exported.push([...batch]);
    }, { maxBatchSize: 2 });
    const sink = new ProcessedObservabilitySink(new MemoryObservabilitySink(), [processor]);

    const first = event({ trace_id: "t1" });
    const second = event({ trace_id: "t2" });
    const third = event({ trace_id: "t3" });
    sink.emit(first);
    expect(processor.pendingCount()).toBe(1);
    sink.emit(second);
    expect(exported).toEqual([[first, second]]);
    sink.emit(third);
    sink.flush();

    expect(exported).toEqual([[first, second], [third]]);
    expect(processor.pendingCount()).toBe(0);
  });

  it("records processor failures while preserving the primary sink in continue mode", () => {
    const primary = new MemoryObservabilitySink();
    const processor: SinkProcessor = {
      onEvent() {
        throw new Error("exporter down");
      },
      flush() {}
    };
    const sink = new ProcessedObservabilitySink(primary, [processor], { processorFailureMode: "continue" });
    const observation = event();

    sink.emit(observation);

    expect(primary.read()).toEqual([observation]);
    expect(sink.errors()).toHaveLength(1);
    expect(sink.errors()[0]?.phase).toBe("onEvent");
    expect(sink.errors()[0]?.error.message).toBe("exporter down");
  });

  it("throws processor failures by default after the primary sink records the event", () => {
    const primary = new MemoryObservabilitySink();
    const processor: SinkProcessor = {
      onEvent() {
        throw new Error("bad processor");
      },
      flush() {}
    };
    const sink = new ProcessedObservabilitySink(primary, [processor]);
    const observation = event();

    expect(() => {
      sink.emit(observation);
    }).toThrow("bad processor");
    expect(primary.read()).toEqual([observation]);
    expect(sink.errors()).toHaveLength(1);
  });

  it("rejects invalid batching sizes", () => {
    expect(() => new BatchingSinkProcessor(() => {}, { maxBatchSize: 0 })).toThrow(
      "maxBatchSize must be a positive integer"
    );
  });
});
