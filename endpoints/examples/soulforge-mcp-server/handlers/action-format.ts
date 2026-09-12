import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { scoreActionFormat } from "../../../../eval/score/action-format.js";
import type { ActionFormat, ActionFormatReport } from "../../../../eval/score/action-format.js";
import type { SoulMetadata } from "../../../../eval/src/types.js";

export interface ActionFormatCheckInput {
  output: string;
  soul_path?: string;
  expected_format?: ActionFormat;
  min_score?: number;
}

export interface ActionFormatCheckOutput {
  passed: boolean;
  score: number;
  min_score: number;
  expected_format?: ActionFormat;
  declared_format?: ActionFormat;
  detected_format: ActionFormat;
  detected_formats: readonly ActionFormat[];
  issues: Array<{
    code: string;
    detail: string;
  }>;
}

const soulsDir = resolve(
  new URL("../../../..", import.meta.url).pathname,
  "souls/examples"
);

function loadSoulMetadata(soulPath: string | undefined): Pick<SoulMetadata, "content"> {
  const name = soulPath ?? "starter-soul.md";
  const absPath =
    name.includes("/") || name.includes("\\")
      ? resolve(name)
      : join(soulsDir, name.endsWith(".md") ? name : `${name}.md`);

  return { content: readFileSync(absPath, "utf8") };
}

export function actionFormatCheck(input: ActionFormatCheckInput): ActionFormatCheckOutput {
  if (input.output.trim().length === 0) {
    throw new Error("output must be a non-empty string");
  }

  const options: { expectedFormat?: ActionFormat; minScore?: number } = {};
  if (input.expected_format !== undefined) options.expectedFormat = input.expected_format;
  if (input.min_score !== undefined) options.minScore = input.min_score;

  const report: ActionFormatReport = scoreActionFormat(
    loadSoulMetadata(input.soul_path),
    input.output,
    options
  );

  return {
    passed: report.passed,
    score: report.score,
    min_score: report.min_score,
    ...(report.expected_format !== undefined ? { expected_format: report.expected_format } : {}),
    ...(report.declared_format !== undefined ? { declared_format: report.declared_format } : {}),
    detected_format: report.detected_format,
    detected_formats: report.detected_formats,
    issues: report.issues.map((issue) => ({ code: issue.code, detail: issue.detail })),
  };
}
