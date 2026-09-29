export type ProcessorExportTraceEvent = {
  readonly trace_id?: string;
  readonly traceId?: string;
  readonly session_id?: string;
  readonly sessionId?: string;
  readonly kind?: string;
  readonly type?: string;
  readonly event?: string;
  readonly processor?: string;
  readonly processor_name?: string;
  readonly exporter?: string;
  readonly export_target?: string;
  readonly target?: string;
  readonly status?: string;
  readonly ok?: boolean;
  readonly success?: boolean;
  readonly batch_id?: string;
  readonly batchId?: string;
  readonly receipt_id?: string;
  readonly receiptId?: string;
  readonly error_type?: string;
  readonly error?: unknown;
  readonly record_count?: number;
  readonly records?: unknown;
  readonly events?: unknown;
  readonly [key: string]: unknown;
};

export type ProcessorExportCoverageIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_required_exporter"
  | "missing_receipt"
  | "missing_batch_id"
  | "missing_record_count"
  | "failed_export_without_error"
  | "unexpected_failed_export";

export interface ExpectedProcessorExport {
  readonly exporter: string;
  readonly minBatches?: number;
  readonly allowFailures?: boolean;
  readonly description?: string;
}

export interface ProcessorExportCoverageOptions {
  readonly expectedExporters: readonly (string | ExpectedProcessorExport)[];
  readonly minScore?: number;
  readonly requireReceipt?: boolean;
  readonly requireBatchId?: boolean;
  readonly requireRecordCount?: boolean;
  readonly allowUnexpectedFailures?: boolean;
}

export interface ProcessorExportCoverageIssue {
  readonly code: ProcessorExportCoverageIssueCode;
  readonly detail: string;
  readonly exporter?: string;
  readonly batch_id?: string | undefined;
  readonly index?: number;
}

export interface ProcessorExportCoverageSignal {
  readonly exporter: string;
  readonly observed_batches: number;
  readonly successful_batches: number;
  readonly failed_batches: number;
  readonly expected_batches: number;
  readonly passed: boolean;
}

export interface ProcessorExportCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly export_event_count: number;
  readonly expected_exporter_count: number;
  readonly signals: readonly ProcessorExportCoverageSignal[];
  readonly issues: readonly ProcessorExportCoverageIssue[];
}

type ParsedTrace = { readonly events: readonly ProcessorExportTraceEvent[]; readonly issues: readonly ProcessorExportCoverageIssue[] };
type NormalizedExpected = { readonly exporter: string; readonly minBatches: number; readonly allowFailures: boolean };
type ExportObservation = { readonly exporter: string; readonly ok: boolean; readonly batchId?: string | undefined; readonly receiptId?: string | undefined; readonly recordCount?: number | undefined; readonly hasError: boolean; readonly index: number };

/**
 * Scores whether observability processor fan-out/export traces contain replayable export receipts.
 *
 * Use this for JSONL processors that write to multiple sinks (file, webhook, dashboard, data warehouse).
 * A trace passes only when every expected exporter emitted enough batches and every export carries
 * receipt/batch/count evidence unless explicitly relaxed by options.
 */
export function scoreProcessorExportCoverage(
  trace: string | readonly ProcessorExportTraceEvent[] | readonly unknown[],
  options: ProcessorExportCoverageOptions
): ProcessorExportCoverageReport {
  const expected = normalizeExpected(options.expectedExporters);
  const parsed = parseTrace(trace);
  const minScore = options.minScore ?? 1;
  const requireReceipt = options.requireReceipt ?? true;
  const requireBatchId = options.requireBatchId ?? true;
  const requireRecordCount = options.requireRecordCount ?? true;
  const allowUnexpectedFailures = options.allowUnexpectedFailures ?? false;
  const issues: ProcessorExportCoverageIssue[] = [...parsed.issues];

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
  }

  const observations = parsed.events
    .map((event, index) => toExportObservation(event, index))
    .filter((event): event is ExportObservation => event !== undefined);

  for (const observation of observations) {
    if (requireReceipt && observation.receiptId === undefined) {
      issues.push({ code: "missing_receipt", detail: `${observation.exporter} export has no receipt id`, exporter: observation.exporter, batch_id: observation.batchId, index: observation.index });
    }
    if (requireBatchId && observation.batchId === undefined) {
      issues.push({ code: "missing_batch_id", detail: `${observation.exporter} export has no batch id`, exporter: observation.exporter, index: observation.index });
    }
    if (requireRecordCount && observation.recordCount === undefined) {
      issues.push({ code: "missing_record_count", detail: `${observation.exporter} export has no record count`, exporter: observation.exporter, batch_id: observation.batchId, index: observation.index });
    }
    if (!observation.ok && !observation.hasError) {
      issues.push({ code: "failed_export_without_error", detail: `${observation.exporter} export failed without error evidence`, exporter: observation.exporter, batch_id: observation.batchId, index: observation.index });
    }
  }

  const expectedByName = new Map(expected.map((entry) => [entry.exporter, entry]));
  const signals = expected.map((entry) => {
    const matching = observations.filter((observation) => observation.exporter === entry.exporter);
    const successful = matching.filter((observation) => observation.ok).length;
    const failed = matching.length - successful;
    const passed = successful >= entry.minBatches && (entry.allowFailures || failed === 0);
    if (successful < entry.minBatches) {
      issues.push({ code: "missing_required_exporter", detail: `${entry.exporter} observed ${String(successful)}/${String(entry.minBatches)} successful export batch(es)`, exporter: entry.exporter });
    }
    if (!entry.allowFailures && failed > 0) {
      issues.push({ code: "unexpected_failed_export", detail: `${entry.exporter} observed ${String(failed)} failed export batch(es)`, exporter: entry.exporter });
    }
    return { exporter: entry.exporter, observed_batches: matching.length, successful_batches: successful, failed_batches: failed, expected_batches: entry.minBatches, passed } satisfies ProcessorExportCoverageSignal;
  });

  if (!allowUnexpectedFailures) {
    for (const observation of observations) {
      if (!observation.ok && !expectedByName.has(observation.exporter)) {
        issues.push({ code: "unexpected_failed_export", detail: `unexpected exporter ${observation.exporter} failed`, exporter: observation.exporter, batch_id: observation.batchId, index: observation.index });
      }
    }
  }

  const covered = signals.filter((signal) => signal.passed).length;
  const score = round(Math.max(0, covered / Math.max(1, signals.length) - parsed.issues.length / Math.max(1, parsed.events.length + expected.length)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    export_event_count: observations.length,
    expected_exporter_count: expected.length,
    signals,
    issues
  };
}

function parseTrace(trace: string | readonly ProcessorExportTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { events: trace.filter(isRecord).map((event) => event as ProcessorExportTraceEvent), issues: [] };
  }
  const events: ProcessorExportTraceEvent[] = [];
  const issues: ProcessorExportCoverageIssue[] = [];
  for (const [index, line] of trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as ProcessorExportTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

function normalizeExpected(expectedExporters: readonly (string | ExpectedProcessorExport)[]): readonly NormalizedExpected[] {
  if (!Array.isArray(expectedExporters) || expectedExporters.length === 0) {
    throw new Error("processor export coverage expectedExporters must be a non-empty array");
  }
  const seen = new Set<string>();
  return expectedExporters.map((entry) => {
    const exporter = normalizeName(typeof entry === "string" ? entry : entry.exporter);
    const minBatches = typeof entry === "string" ? 1 : entry.minBatches ?? 1;
    const allowFailures = typeof entry === "string" ? false : entry.allowFailures ?? false;
    if (exporter.length === 0) throw new Error("processor export coverage exporter names must be non-empty");
    if (seen.has(exporter)) throw new Error(`processor export coverage exporter '${exporter}' is duplicated`);
    if (!Number.isInteger(minBatches) || minBatches <= 0) throw new Error(`processor export coverage minBatches for '${exporter}' must be a positive integer`);
    seen.add(exporter);
    return { exporter, minBatches, allowFailures };
  });
}

function toExportObservation(event: ProcessorExportTraceEvent, index: number): ExportObservation | undefined {
  const kind = normalizeName(stringFrom(event.kind) ?? stringFrom(event.type) ?? stringFrom(event.event) ?? "");
  const looksLikeExport = kind.includes("export") || kind === "processor_batch" || stringFrom(event.exporter) !== undefined || stringFrom(event.export_target) !== undefined;
  if (!looksLikeExport) return undefined;
  const exporter = normalizeName(stringFrom(event.exporter) ?? stringFrom(event.export_target) ?? stringFrom(event.target) ?? stringFrom(event.processor_name) ?? stringFrom(event.processor) ?? "default");
  const status = normalizeName(stringFrom(event.status) ?? "");
  const ok = typeof event.ok === "boolean" ? event.ok : typeof event.success === "boolean" ? event.success : !(status === "failed" || status === "error" || status === "rejected");
  return {
    exporter,
    ok,
    batchId: stringFrom(event.batch_id) ?? stringFrom(event.batchId),
    receiptId: stringFrom(event.receipt_id) ?? stringFrom(event.receiptId),
    recordCount: numberFrom(event.record_count) ?? arrayLength(event.records) ?? arrayLength(event.events),
    hasError: stringFrom(event.error_type) !== undefined || event.error !== undefined,
    index
  };
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/[\s./:-]+/gu, "_").replace(/^_+|_+$/gu, "");
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function numberFrom(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function arrayLength(value: unknown): number | undefined {
  return Array.isArray(value) ? value.length : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
