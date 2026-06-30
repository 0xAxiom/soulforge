import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TraceRecord } from "./index.js";

export type TrajectoryExportFormat = "sharegpt";

export interface ShareGptMessage {
  readonly from: "human" | "gpt";
  readonly value: string;
}

export interface ShareGptTrajectory {
  readonly id: string;
  readonly conversations: readonly ShareGptMessage[];
  readonly metadata: {
    readonly soul_version: string;
    readonly golden_id: string;
    readonly session_id: string;
    readonly turn_id: string;
    readonly tools_called: readonly string[];
    readonly metric_passed: boolean;
    readonly cost_usd: number;
    readonly duration_ms: number;
    readonly created_at: string;
    readonly replay_mode: string;
    readonly cache_hit?: boolean;
  };
}

export interface ExportTrajectoriesOptions {
  readonly tracePath: string;
  readonly outPath?: string;
  readonly format?: TrajectoryExportFormat;
  /** Keep failed traces when true. Defaults to false so training exports prefer known-good behavior. */
  readonly includeFailed?: boolean;
}

export interface ExportTrajectoriesSummary {
  readonly format: TrajectoryExportFormat;
  readonly tracePath: string;
  readonly outPath?: string;
  readonly recordsRead: number;
  readonly recordsExported: number;
  readonly skippedFailed: number;
  readonly trajectories: readonly ShareGptTrajectory[];
}

export function exportTrajectories(options: ExportTrajectoriesOptions): ExportTrajectoriesSummary {
  const format = options.format ?? "sharegpt";
  if (format !== "sharegpt") throw new Error(`Unsupported trajectory export format: ${format}`);

  const records = readTraceJsonl(options.tracePath);
  const includeFailed = options.includeFailed ?? false;
  const trajectories = records.filter((record) => includeFailed || record.metric_passed).map(toShareGptTrajectory);
  const skippedFailed = records.length - trajectories.length;

  if (options.outPath !== undefined) {
    mkdirSync(dirname(options.outPath), { recursive: true });
    writeFileSync(options.outPath, `${JSON.stringify(trajectories, null, 2)}\n`, "utf8");
  }

  return {
    format,
    tracePath: options.tracePath,
    ...(options.outPath === undefined ? {} : { outPath: options.outPath }),
    recordsRead: records.length,
    recordsExported: trajectories.length,
    skippedFailed,
    trajectories
  };
}

export function toShareGptTrajectory(record: TraceRecord): ShareGptTrajectory {
  const replay = record.replay as TraceRecord["replay"] & { readonly cache_hit?: boolean };
  return {
    id: `${record.soul_version}:${record.golden_id}:${record.turn_id}`,
    conversations: [
      { from: "human", value: record.input },
      { from: "gpt", value: record.output }
    ],
    metadata: {
      soul_version: record.soul_version,
      golden_id: record.golden_id,
      session_id: record.session_id,
      turn_id: record.turn_id,
      tools_called: record.tools_called,
      metric_passed: record.metric_passed,
      cost_usd: record.cost_usd,
      duration_ms: record.duration_ms,
      created_at: record.created_at,
      replay_mode: record.replay.mode,
      ...(replay.cache_hit === undefined ? {} : { cache_hit: replay.cache_hit })
    }
  };
}

export function formatTrajectoryExportSummary(summary: ExportTrajectoriesSummary): string {
  const destination = summary.outPath ?? "stdout";
  return [
    "SoulForge trajectory export",
    `Format: ${summary.format}`,
    `Trace: ${summary.tracePath}`,
    `Output: ${destination}`,
    `Records read: ${summary.recordsRead}`,
    `Records exported: ${summary.recordsExported}`,
    `Failed skipped: ${summary.skippedFailed}`
  ].join("\n");
}

function readTraceJsonl(path: string): TraceRecord[] {
  const text = readFileSync(path, "utf8").trim();
  if (text.length === 0) return [];
  return text.split("\n").map((line, index) => parseTraceRecord(line, index + 1));
}

function parseTraceRecord(line: string, lineNumber: number): TraceRecord {
  try {
    return JSON.parse(line) as TraceRecord;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown parse error";
    throw new Error(`Invalid trace JSONL at line ${lineNumber}: ${detail}`);
  }
}
