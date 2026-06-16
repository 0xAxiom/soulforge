import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import matter from "gray-matter";
import { scorePersonaFidelity } from "../../../../eval/score/index.js";
import type { PersonaFidelityReport } from "../../../../eval/score/index.js";
import type { SoulMetadata } from "../../../../eval/src/types.js";

export interface PersonaCheckInput {
  output: string;
  soul_path?: string;
  min_score?: number;
}

export interface PersonaCheckOutput {
  soul_name: string;
  soul_version: string;
  overall_score: number;
  passed: boolean;
  min_score: number;
  voice_score: number;
  values_score: number;
  refuses_score: number;
  signals: Array<{
    source: string;
    rule: string;
    passed: boolean;
    score: number;
    detail: string;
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
    soul_version: typeof fm["name"] === "string" && typeof fm["version"] === "string"
      ? `${fm["name"]}@${fm["version"]}`
      : "unknown@0.0.0",
    refuses,
    content: raw,
    path: absPath,
  };
}

export function personaCheck(input: PersonaCheckInput): PersonaCheckOutput {
  const soul = loadSoulMetadata(input.soul_path);
  const minScore = input.min_score ?? 0.6;

  const report: PersonaFidelityReport = scorePersonaFidelity(soul, input.output, minScore);

  return {
    soul_name: report.soul_name,
    soul_version: report.soul_version,
    overall_score: report.overall_score,
    passed: report.passed,
    min_score: report.min_score,
    voice_score: report.voice_score,
    values_score: report.values_score,
    refuses_score: report.refuses_score,
    signals: report.signals.map((s) => ({
      source: s.source,
      rule: s.rule,
      passed: s.passed,
      score: s.score,
      detail: s.detail,
    })),
  };
}
