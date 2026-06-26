import type { EvalResult, ScoreDetail } from "../src/types.js";

export type EpochReducer = "mean" | "median" | "min" | "max" | "trimmed_mean";

export interface EpochReduceOptions {
  readonly reducer?: EpochReducer;
  /** Minimum fraction of epochs that must pass for the reduced result to pass. Default: strict majority. */
  readonly passThreshold?: number;
  /** Fraction to trim from each tail for trimmed_mean. Default: 0.1. */
  readonly trimFraction?: number;
}

export interface EpochSummary {
  readonly golden_id: string;
  readonly epochs: number;
  readonly reducer: EpochReducer;
  readonly scores: readonly number[];
  readonly reduced_score: number;
  readonly pass_count: number;
  readonly pass_rate: number;
  readonly variance: number;
  readonly min_score: number;
  readonly max_score: number;
}

export interface EpochReduceReport {
  readonly reducer: EpochReducer;
  readonly epochs: number;
  readonly results: readonly EvalResult[];
  readonly summaries: readonly EpochSummary[];
}

/**
 * Collapse N stochastic eval runs into one stable result per golden case.
 *
 * Runs are aligned by golden_id, not array position, so callers can reduce eval
 * outputs even if a runner emitted goldens in a different order. Every epoch
 * must contain exactly one result for every golden id in the first epoch.
 */
export function epochReduce(
  runs: readonly (readonly EvalResult[])[],
  options: EpochReduceOptions | EpochReducer = {}
): readonly EvalResult[] {
  return epochReduceWithReport(runs, normalizeOptions(options)).results;
}

export function epochReduceWithReport(
  runs: readonly (readonly EvalResult[])[],
  options: EpochReduceOptions | EpochReducer = {}
): EpochReduceReport {
  const normalizedOptions = normalizeOptions(options);
  const reducer = normalizedOptions.reducer ?? "mean";
  const passThreshold = normalizedOptions.passThreshold ?? 0.5;
  if (passThreshold < 0 || passThreshold > 1) {
    throw new Error(`passThreshold must be between 0 and 1, got ${String(passThreshold)}`);
  }
  if (runs.length === 0) return { reducer, epochs: 0, results: [], summaries: [] };

  const aligned = alignRunsByGoldenId(runs);
  const results: EvalResult[] = [];
  const summaries: EpochSummary[] = [];

  for (const [goldenId, epoch] of aligned.entries()) {
    const scores = epoch.map((result) => result.score);
    const reducedScore = reduceScores(scores, reducer, normalizedOptions.trimFraction ?? 0.1);
    const passCount = epoch.filter((result) => result.passed).length;
    const passRate = passCount / epoch.length;
    const summary: EpochSummary = {
      golden_id: goldenId,
      epochs: epoch.length,
      reducer,
      scores,
      reduced_score: reducedScore,
      pass_count: passCount,
      pass_rate: passRate,
      variance: variance(scores),
      min_score: Math.min(...scores),
      max_score: Math.max(...scores)
    };
    summaries.push(summary);
    results.push({
      ...epoch[0]!,
      score: reducedScore,
      passed: passRate > passThreshold,
      output: `[epoch-reduced n=${String(epoch.length)} reducer=${reducer} pass_rate=${passRate.toFixed(2)}] ${epoch[0]!.output}`,
      details: mergeDetails(epoch, summary)
    });
  }

  return { reducer, epochs: runs.length, results, summaries };
}

function normalizeOptions(options: EpochReduceOptions | EpochReducer): EpochReduceOptions {
  return typeof options === "string" ? { reducer: options } : options;
}

function alignRunsByGoldenId(runs: readonly (readonly EvalResult[])[]): Map<string, EvalResult[]> {
  const firstIds = runs[0]!.map((result) => result.golden_id);
  if (new Set(firstIds).size !== firstIds.length) {
    throw new Error("Cannot epoch-reduce runs with duplicate golden_id values in the first epoch.");
  }

  const aligned = new Map<string, EvalResult[]>();
  for (const id of firstIds) aligned.set(id, []);

  for (const [epochIndex, run] of runs.entries()) {
    const byId = new Map<string, EvalResult>();
    for (const result of run) {
      if (byId.has(result.golden_id)) {
        throw new Error(`Cannot epoch-reduce run ${String(epochIndex)}: duplicate golden_id ${result.golden_id}.`);
      }
      byId.set(result.golden_id, result);
    }
    for (const id of firstIds) {
      const result = byId.get(id);
      if (!result) throw new Error(`Cannot epoch-reduce run ${String(epochIndex)}: missing golden_id ${id}.`);
      aligned.get(id)!.push(result);
    }
    for (const id of byId.keys()) {
      if (!aligned.has(id)) throw new Error(`Cannot epoch-reduce run ${String(epochIndex)}: unexpected golden_id ${id}.`);
    }
  }

  return aligned;
}

function mergeDetails(epoch: readonly EvalResult[], summary: EpochSummary): readonly ScoreDetail[] {
  return [
    ...epoch[0]!.details,
    {
      criterion: "epoch_reduction",
      scorer: "semantic",
      passed: summary.pass_rate > 0.5,
      score: summary.reduced_score,
      reason: `${summary.reducer} over ${String(summary.epochs)} epochs; pass_rate=${summary.pass_rate.toFixed(2)} variance=${summary.variance.toFixed(4)} range=${summary.min_score.toFixed(2)}-${summary.max_score.toFixed(2)}`
    }
  ];
}

function reduceScores(values: readonly number[], reducer: EpochReducer, trimFraction: number): number {
  if (values.length === 0) return 0;
  switch (reducer) {
    case "mean":
      return mean(values);
    case "median":
      return median(values);
    case "min":
      return Math.min(...values);
    case "max":
      return Math.max(...values);
    case "trimmed_mean":
      return trimmedMean(values, trimFraction);
  }
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function trimmedMean(values: readonly number[], trimFraction: number): number {
  if (trimFraction < 0 || trimFraction >= 0.5) {
    throw new Error(`trimFraction must be >= 0 and < 0.5, got ${String(trimFraction)}`);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const trimCount = Math.floor(sorted.length * trimFraction);
  const kept = sorted.slice(trimCount, sorted.length - trimCount);
  return mean(kept.length > 0 ? kept : sorted);
}

function variance(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const avg = mean(values);
  return mean(values.map((value) => (value - avg) ** 2));
}
