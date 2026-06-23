import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import matter from "gray-matter";
import { scoreHallucination } from "../../../../eval/score/hallucination-detector.js";
import type { HallucinationReport } from "../../../../eval/score/hallucination-detector.js";
import type { GoldenCase, SoulMetadata } from "../../../../eval/src/types.js";

export interface HallucinationCheckInput {
  output: string;
  input?: string;
  allowed_tools?: string[];
  context?: string;
  soul_path?: string;
  min_score?: number;
}

export interface HallucinationCheckOutput {
  soul_name: string;
  soul_version: string;
  overall_score: number;
  passed: boolean;
  min_score: number;
  risk_level: string;
  category_scores: {
    phantom_tool: number;
    unsourced_specific: number;
    temporal_fabrication: number;
    scope_overreach: number;
    confidence_inflation: number;
  };
  signals: Array<{
    category: string;
    rule: string;
    passed: boolean;
    score: number;
    detail: string;
    evidence: readonly string[];
  }>;
}

const soulsDir = resolve(
  new URL("../../../..", import.meta.url).pathname,
  "souls/examples"
);

function loadSoulMetadata(soulPath: string | undefined): SoulMetadata {
  const name = soulPath ?? "starter-soul.md";
  const absPath =
    name.includes("/") || name.includes("\\")
      ? resolve(name)
      : join(soulsDir, name.endsWith(".md") ? name : `${name}.md`);

  const raw = readFileSync(absPath, "utf8");
  const { data } = matter(raw);
  const fm = data as Record<string, unknown>;

  const refuses = Array.isArray(fm["refuses"])
    ? (fm["refuses"] as unknown[]).filter((r): r is string => typeof r === "string")
    : [];

  return {
    name: typeof fm["name"] === "string" ? fm["name"] : "(unknown)",
    version: typeof fm["version"] === "string" ? fm["version"] : "0.0.0",
    soul_version:
      typeof fm["name"] === "string" && typeof fm["version"] === "string"
        ? `${fm["name"]}@${fm["version"]}`
        : "unknown@0.0.0",
    refuses,
    content: raw,
    path: absPath,
  };
}

function buildMinimalGolden(input: string, allowedTools: string[]): GoldenCase {
  return {
    id: "mcp-hallucination-check",
    input,
    expected_behavior: {
      summary: "",
      replay_output: "",
    },
    criteria: [],
    allowed_tools: allowedTools,
    refusal_expected: false,
    tags: [],
  };
}

export function hallucinationCheck(input: HallucinationCheckInput): HallucinationCheckOutput {
  const soul = loadSoulMetadata(input.soul_path);
  const golden = buildMinimalGolden(input.input ?? "", input.allowed_tools ?? []);

  const hallucinationOpts: { context?: string; minScore?: number } = {};
  if (input.context !== undefined) hallucinationOpts.context = input.context;
  if (input.min_score !== undefined) hallucinationOpts.minScore = input.min_score;

  const report: HallucinationReport = scoreHallucination(
    soul,
    golden,
    input.output,
    hallucinationOpts
  );

  return {
    soul_name: report.soul_name,
    soul_version: report.soul_version,
    overall_score: report.overall_score,
    passed: report.passed,
    min_score: report.min_score,
    risk_level: report.risk_level,
    category_scores: { ...report.category_scores },
    signals: report.signals.map((s) => ({
      category: s.category,
      rule: s.rule,
      passed: s.passed,
      score: s.score,
      detail: s.detail,
      evidence: s.evidence,
    })),
  };
}
