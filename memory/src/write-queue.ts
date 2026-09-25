export type MemoryWriteStatus = "queued" | "writing" | "written" | "failed";

export interface MemoryWriteJob<TInput> {
  readonly id: string;
  readonly input: TInput;
  readonly enqueued_at: string;
  readonly trace_id?: string;
  readonly session_id?: string;
  readonly turn_id?: string;
}

export interface MemoryWriteReceipt<TResult = unknown> {
  readonly receipt_type: "memory_write_queue_receipt";
  readonly job_id: string;
  readonly status: MemoryWriteStatus;
  readonly enqueued_at: string;
  readonly started_at?: string;
  readonly completed_at?: string;
  readonly trace_id?: string;
  readonly session_id?: string;
  readonly turn_id?: string;
  readonly result?: TResult;
  readonly error?: string;
}

export interface EnqueueMemoryWriteOptions {
  readonly jobId?: string;
  readonly traceId?: string;
  readonly sessionId?: string;
  readonly turnId?: string;
}

export interface MemoryWriteQueueOptions<TInput, TResult> {
  readonly writer: (input: TInput, job: MemoryWriteJob<TInput>) => Promise<TResult> | TResult;
  readonly now?: () => Date;
  readonly idFactory?: () => string;
}

export interface DrainMemoryWriteQueueReport<TResult = unknown> {
  readonly queued: number;
  readonly written: number;
  readonly failed: number;
  readonly receipts: readonly MemoryWriteReceipt<TResult>[];
}

/**
 * Deterministic local write queue for memory paths that should not block a model turn.
 *
 * `enqueue()` returns immediately with a queued receipt. Callers keep the queue instance
 * alive and call `drain()` at safe boundaries (before process exit, endpoint response, or
 * test assertion) to await every pending write and surface failures as receipts.
 */
export class MemoryWriteQueue<TInput, TResult = unknown> {
  private readonly writer: (input: TInput, job: MemoryWriteJob<TInput>) => Promise<TResult> | TResult;
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private readonly pending: MemoryWriteJob<TInput>[] = [];
  private readonly receiptsByJobId = new Map<string, MemoryWriteReceipt<TResult>>();
  private draining: Promise<DrainMemoryWriteQueueReport<TResult>> | undefined;

  constructor(options: MemoryWriteQueueOptions<TInput, TResult>) {
    this.writer = options.writer;
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? defaultIdFactory;
  }

  enqueue(input: TInput, options: EnqueueMemoryWriteOptions = {}): MemoryWriteReceipt<TResult> {
    const jobId = options.jobId ?? this.idFactory();
    const job: MemoryWriteJob<TInput> = {
      id: jobId,
      input,
      enqueued_at: this.now().toISOString(),
      ...(options.traceId !== undefined ? { trace_id: options.traceId } : {}),
      ...(options.sessionId !== undefined ? { session_id: options.sessionId } : {}),
      ...(options.turnId !== undefined ? { turn_id: options.turnId } : {})
    };
    if (this.receiptsByJobId.has(job.id)) {
      throw new Error(`Memory write job already exists: ${job.id}`);
    }
    this.pending.push(job);
    const receipt = compactReceipt<TResult>({
      receipt_type: "memory_write_queue_receipt",
      job_id: job.id,
      status: "queued",
      enqueued_at: job.enqueued_at,
      ...(job.trace_id !== undefined ? { trace_id: job.trace_id } : {}),
      ...(job.session_id !== undefined ? { session_id: job.session_id } : {}),
      ...(job.turn_id !== undefined ? { turn_id: job.turn_id } : {})
    });
    this.receiptsByJobId.set(job.id, receipt);
    return receipt;
  }

  snapshot(): readonly MemoryWriteReceipt<TResult>[] {
    return Array.from(this.receiptsByJobId.values());
  }

  pendingCount(): number {
    return this.pending.length;
  }

  drain(): Promise<DrainMemoryWriteQueueReport<TResult>> {
    if (this.draining !== undefined) return this.draining;
    this.draining = this.drainInternal().finally(() => {
      this.draining = undefined;
    });
    return this.draining;
  }

  private async drainInternal(): Promise<DrainMemoryWriteQueueReport<TResult>> {
    const queued = this.pending.length;
    const drained: MemoryWriteReceipt<TResult>[] = [];
    while (this.pending.length > 0) {
      const job = this.pending.shift();
      if (job === undefined) break;
      const started = compactReceipt<TResult>({
        ...this.receiptsByJobId.get(job.id),
        receipt_type: "memory_write_queue_receipt",
        job_id: job.id,
        status: "writing",
        enqueued_at: job.enqueued_at,
        started_at: this.now().toISOString()
      });
      this.receiptsByJobId.set(job.id, started);
      try {
        const result = await this.writer(job.input, job);
        const written = compactReceipt<TResult>({
          ...started,
          status: "written",
          completed_at: this.now().toISOString(),
          result
        });
        this.receiptsByJobId.set(job.id, written);
        drained.push(written);
      } catch (error) {
        const failed = compactReceipt<TResult>({
          ...started,
          status: "failed",
          completed_at: this.now().toISOString(),
          error: error instanceof Error ? error.message : String(error)
        });
        this.receiptsByJobId.set(job.id, failed);
        drained.push(failed);
      }
    }
    const written = drained.filter((receipt) => receipt.status === "written").length;
    const failed = drained.filter((receipt) => receipt.status === "failed").length;
    return { queued, written, failed, receipts: drained };
  }
}

function defaultIdFactory(): string {
  return `memwrite_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function compactReceipt<TResult>(receipt: MemoryWriteReceipt<TResult>): MemoryWriteReceipt<TResult> {
  return Object.fromEntries(Object.entries(receipt).filter(([, value]) => value !== undefined)) as MemoryWriteReceipt<TResult>;
}
