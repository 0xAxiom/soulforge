#!/usr/bin/env node
/**
 * observability/cli.ts — print a session report from a JSONL obs file.
 *
 * Usage:
 *   npx tsx observability/cli.ts                        # today's default file
 *   npx tsx observability/cli.ts --date 2026-06-04      # a specific date
 *   npx tsx observability/cli.ts --path /tmp/run.jsonl  # explicit file path
 *   npx tsx observability/cli.ts --json                 # machine-readable JSON
 */

import { readFileSync } from "node:fs";
import { dailyObservabilityPath, readJsonlEvents } from "./src/jsonl.js";
import { buildReport, formatReport } from "./src/report.js";

// ─── Arg parsing ──────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
let targetPath: string | undefined;
let jsonMode = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--date" && args[i + 1]) {
    const dateStr = args[++i] as string;
    const parsed = new Date(dateStr);
    if (isNaN(parsed.getTime())) {
      console.error(`Invalid date: ${dateStr}. Expected YYYY-MM-DD.`);
      process.exit(1);
    }
    targetPath = dailyObservabilityPath(undefined, parsed);
  } else if (arg === "--path" && args[i + 1]) {
    targetPath = args[++i] as string;
  } else if (arg === "--json") {
    jsonMode = true;
  } else if (arg === "--help" || arg === "-h") {
    console.log([
      "Usage: npx tsx observability/cli.ts [options]",
      "",
      "Options:",
      "  --date YYYY-MM-DD   Read events from the daily file for this date",
      "  --path <file>       Read events from an explicit JSONL file path",
      "  --json              Output machine-readable JSON instead of formatted text",
      "  --help, -h          Show this help",
      "",
      "Defaults to today's observability file (~/.soulforge/obs/YYYY-MM-DD.jsonl).",
      "Override the directory with SOULFORGE_OBS_DIR.",
    ].join("\n"));
    process.exit(0);
  }
}

const resolvedPath = targetPath ?? dailyObservabilityPath();

// ─── Read & report ────────────────────────────────────────────────────────────

let raw: string;
try {
  raw = readFileSync(resolvedPath, "utf8");
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ENOENT") {
    console.error(`No observability file at: ${resolvedPath}`);
    console.error("Run an agent first, or pass --path to a JSONL file.");
  } else {
    console.error(`Failed to read ${resolvedPath}: ${String(err)}`);
  }
  process.exit(1);
}

const events = readJsonlEvents(raw);
const report = buildReport(events);

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  process.stdout.write(formatReport(report, resolvedPath));
}
