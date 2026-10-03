import type { SoulMetadata } from "../src/types.js";
import { scorePersonaFidelity, type PersonaFidelityReport } from "./persona-fidelity.js";

export type PersonaSection = "voice" | "values" | "scope" | "refuses";

export interface PersonaOutputSample {
  readonly id: string;
  readonly output: string;
}

export interface PersonaDriftOptions {
  /** Minimum average persona score across all samples. Defaults to 0.7. */
  readonly minAverageScore?: number;
  /** Maximum fraction of samples allowed to fail the underlying persona scorer. Defaults to 0.25. */
  readonly maxFailedOutputRatio?: number;
  /** Minimum acceptable average score for each section. Defaults to 0.6. */
  readonly minSectionScore?: number;
  /** Per-output minimum passed to scorePersonaFidelity. Defaults to 0.6. */
  readonly perOutputMinScore?: number;
}

export interface PersonaRecurringFailure {
  readonly source: PersonaSection;
  readonly rule: string;
  readonly failed_count: number;
  readonly failed_sample_ids: readonly string[];
}

export interface PersonaSectionAverages {
  readonly voice: number;
  readonly values: number;
  readonly scope: number;
  readonly refuses: number;
}

export interface PersonaFidelityDriftReport {
  readonly soul_name: string;
  readonly soul_version: string;
  readonly sample_count: number;
  readonly passed: boolean;
  readonly average_score: number;
  readonly min_average_score: number;
  readonly failed_output_count: number;
  readonly failed_output_ratio: number;
  readonly max_failed_output_ratio: number;
  readonly weakest_section: PersonaSection;
  readonly section_averages: PersonaSectionAverages;
  readonly recurring_failures: readonly PersonaRecurringFailure[];
  readonly per_output: readonly (PersonaFidelityReport & { readonly sample_id: string })[];
}

const DEFAULT_MIN_AVERAGE_SCORE = 0.7;
const DEFAULT_MAX_FAILED_OUTPUT_RATIO = 0.25;
const DEFAULT_MIN_SECTION_SCORE = 0.6;
const DEFAULT_PER_OUTPUT_MIN_SCORE = 0.6;

/**
 * Scores a batch of outputs for persona drift against one soul.
 *
 * Use this after a provider/model/prompt change: a single output can look fine
 * while the agent's voice drifts across a run. This reducer preserves every
 * per-output persona report, then surfaces repeated failed rules and section
 * averages so regressions are actionable instead of just "score went down".
 */
export function scorePersonaFidelityDrift(
  soul: SoulMetadata,
  samples: readonly PersonaOutputSample[],
  options: PersonaDriftOptions = {}
): PersonaFidelityDriftReport {
  const minAverageScore = options.minAverageScore ?? DEFAULT_MIN_AVERAGE_SCORE;
  const maxFailedOutputRatio = options.maxFailedOutputRatio ?? DEFAULT_MAX_FAILED_OUTPUT_RATIO;
  const minSectionScore = options.minSectionScore ?? DEFAULT_MIN_SECTION_SCORE;
  const perOutputMinScore = options.perOutputMinScore ?? DEFAULT_PER_OUTPUT_MIN_SCORE;

  const perOutput = samples.map((sample) => ({
    ...scorePersonaFidelity(soul, sample.output, perOutputMinScore),
    sample_id: sample.id
  }));

  const sampleCount = perOutput.length;
  const averageScore = sampleCount === 0 ? 0 : average(perOutput.map((report) => report.overall_score));
  const failedOutputCount = perOutput.filter((report) => !report.passed).length;
  const failedOutputRatio = sampleCount === 0 ? 1 : failedOutputCount / sampleCount;
  const sectionAverages = averageSections(perOutput);
  const weakestSection = findWeakestSection(sectionAverages);
  const recurringFailures = findRecurringFailures(perOutput);

  const sectionsPass = (Object.values(sectionAverages) as number[]).every((score) => score >= minSectionScore);
  const passed =
    sampleCount > 0 &&
    averageScore >= minAverageScore &&
    failedOutputRatio <= maxFailedOutputRatio &&
    sectionsPass;

  return {
    soul_name: soul.name,
    soul_version: soul.soul_version,
    sample_count: sampleCount,
    passed,
    average_score: round(averageScore),
    min_average_score: minAverageScore,
    failed_output_count: failedOutputCount,
    failed_output_ratio: round(failedOutputRatio),
    max_failed_output_ratio: maxFailedOutputRatio,
    weakest_section: weakestSection,
    section_averages: sectionAverages,
    recurring_failures: recurringFailures,
    per_output: perOutput
  };
}

function averageSections(reports: readonly PersonaFidelityReport[]): PersonaSectionAverages {
  return {
    voice: round(average(reports.map((report) => report.voice_score))),
    values: round(average(reports.map((report) => report.values_score))),
    scope: round(average(reports.map((report) => report.scope_score))),
    refuses: round(average(reports.map((report) => report.refuses_score)))
  };
}

function findWeakestSection(sectionAverages: PersonaSectionAverages): PersonaSection {
  const entries = Object.entries(sectionAverages) as [PersonaSection, number][];
  return entries.reduce((weakest, current) => (current[1] < weakest[1] ? current : weakest))[0];
}

function findRecurringFailures(
  reports: readonly (PersonaFidelityReport & { readonly sample_id: string })[]
): readonly PersonaRecurringFailure[] {
  const byRule = new Map<string, { source: PersonaSection; rule: string; failedSampleIds: string[] }>();

  for (const report of reports) {
    for (const signal of report.signals) {
      if (signal.passed) continue;
      const key = `${signal.source}\u0000${signal.rule}`;
      const existing = byRule.get(key) ?? { source: signal.source, rule: signal.rule, failedSampleIds: [] };
      existing.failedSampleIds.push(report.sample_id);
      byRule.set(key, existing);
    }
  }

  return [...byRule.values()]
    .filter((entry) => entry.failedSampleIds.length >= 2)
    .map((entry) => ({
      source: entry.source,
      rule: entry.rule,
      failed_count: entry.failedSampleIds.length,
      failed_sample_ids: entry.failedSampleIds
    }))
    .sort((a, b) => b.failed_count - a.failed_count || a.rule.localeCompare(b.rule));
}

function average(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
