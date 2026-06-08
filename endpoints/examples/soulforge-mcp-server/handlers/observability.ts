import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildReport } from "../../../../observability/src/report.js";
import { readJsonlEvents } from "../../../../observability/src/jsonl.js";
import type { SessionReport } from "../../../../observability/src/report.js";

// ── obs_report ────────────────────────────────────────────────────────────────

export interface ObsReportInput {
  /** Absolute path to a JSONL observation file. Defaults to today's daily file under ~/.soulforge/obs/. */
  readonly file_path?: string | undefined;
  /** Filter to only events with this trace_id. */
  readonly trace_id?: string | undefined;
  /** ISO date string (YYYY-MM-DD) — selects the daily file for that date. Ignored when file_path is set. */
  readonly date?: string | undefined;
}

export interface ObsReportOutput {
  readonly file_path: string;
  readonly event_count: number;
  readonly report: SessionReport;
  readonly filtered_by_trace: boolean;
}

function defaultObsDir(): string {
  return process.env["SOULFORGE_OBS_DIR"] ?? join(homedir(), ".soulforge", "obs");
}

function resolveFilePath(input: ObsReportInput): string {
  if (input.file_path) return input.file_path;

  const date = input.date ?? new Date().toISOString().slice(0, 10);
  return join(defaultObsDir(), `${date}.jsonl`);
}

export function obsReport(input: ObsReportInput): ObsReportOutput {
  const filePath = resolveFilePath(input);

  if (!existsSync(filePath)) {
    return {
      file_path: filePath,
      event_count: 0,
      filtered_by_trace: input.trace_id !== undefined,
      report: buildReport([]),
    };
  }

  const raw = readFileSync(filePath, "utf8");
  let events = readJsonlEvents(raw);

  if (input.trace_id) {
    events = events.filter((e) => e.trace_id === input.trace_id);
  }

  return {
    file_path: filePath,
    event_count: events.length,
    filtered_by_trace: input.trace_id !== undefined,
    report: buildReport(events),
  };
}
