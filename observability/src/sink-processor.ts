import type { ObservationEvent, ObservabilitySink } from "./types.js";

export interface SinkProcessor {
  onEvent(event: ObservationEvent): void;
  flush(): void;
}

export type ProcessorFailureMode = "throw" | "continue";

export interface ProcessorSinkOptions {
  /**
   * `throw` keeps observability export fail-closed for tests and local operators.
   * `continue` preserves the primary sink even when an optional secondary exporter fails.
   */
  readonly processorFailureMode?: ProcessorFailureMode;
}

export interface ProcessorErrorRecord {
  readonly processor_index: number;
  readonly phase: "onEvent" | "flush";
  readonly error: Error;
}

export class ProcessedObservabilitySink implements ObservabilitySink {
  private readonly processorErrors: ProcessorErrorRecord[] = [];
  private readonly failureMode: ProcessorFailureMode;

  constructor(
    private readonly sink: ObservabilitySink,
    private readonly processors: readonly SinkProcessor[],
    options: ProcessorSinkOptions = {}
  ) {
    this.failureMode = options.processorFailureMode ?? "throw";
  }

  emit(event: ObservationEvent): void {
    this.sink.emit(event);

    this.processors.forEach((processor, index) => {
      try {
        processor.onEvent(event);
      } catch (error) {
        this.recordProcessorError(index, "onEvent", error);
      }
    });
  }

  flush(): void {
    this.processors.forEach((processor, index) => {
      try {
        processor.flush();
      } catch (error) {
        this.recordProcessorError(index, "flush", error);
      }
    });
  }

  errors(): ProcessorErrorRecord[] {
    return [...this.processorErrors];
  }

  private recordProcessorError(index: number, phase: ProcessorErrorRecord["phase"], error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.processorErrors.push({ processor_index: index, phase, error: normalized });

    if (this.failureMode === "throw") {
      throw normalized;
    }
  }
}

export interface BatchingSinkProcessorOptions {
  readonly maxBatchSize?: number;
}

export type BatchExporter = (events: readonly ObservationEvent[]) => void;

export class BatchingSinkProcessor implements SinkProcessor {
  private readonly maxBatchSize: number;
  private readonly pending: ObservationEvent[] = [];

  constructor(private readonly exporter: BatchExporter, options: BatchingSinkProcessorOptions = {}) {
    this.maxBatchSize = options.maxBatchSize ?? 50;
    if (!Number.isInteger(this.maxBatchSize) || this.maxBatchSize <= 0) {
      throw new Error("maxBatchSize must be a positive integer");
    }
  }

  onEvent(event: ObservationEvent): void {
    this.pending.push(event);
    if (this.pending.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  flush(): void {
    if (this.pending.length === 0) return;
    const batch = this.pending.splice(0, this.pending.length);
    this.exporter(batch);
  }

  pendingCount(): number {
    return this.pending.length;
  }
}
