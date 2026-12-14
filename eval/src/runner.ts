import { performance } from "node:perf_hooks";
import { EvalCache, createCacheKey } from "../cache/index.js";
import { loadGoldensForSoul } from "../goldens/index.js";
import { scoreGolden, SCORER_VERSION } from "../score/index.js";
import { JsonlTraceRecorder } from "../traces/index.js";
import type { TraceRecord } from "../traces/index.js";
import { stableJson } from "./json.js";
import { defaultCacheDir, defaultEvalDir, defaultTracePath } from "./paths.js";
import { loadSoul } from "./soul.js";
import type { EvalResult, GoldenCase, JsonObject, SoulMetadata } from "./types.js";

export interface EvalRunOptions {
  readonly soulPath: string;
  readonly goldensRoot?: string;
  readonly evalDir?: string;
  readonly tracePath?: string;
  readonly sessionId?: string;
  readonly useCache?: boolean;
  /** Re-score persisted outputs without invoking the agent/model again. */
  readonly scoreOnly?: boolean;
}

export interface GoldenOutputResolverInput {
  readonly soul: SoulMetadata;
  readonly golden: GoldenCase;
  readonly sessionId: string;
  readonly turnId: string;
}

export type GoldenOutputResolver = (input: GoldenOutputResolverInput) => string | Promise<string>;

export interface ConcurrentEvalRunOptions extends EvalRunOptions {
  /** Maximum number of golden cases evaluated at once. Defaults to 4. */
  readonly concurrency?: number;
  /** Optional async model/agent output supplier. Defaults to deterministic golden replay output. */
  readonly outputResolver?: GoldenOutputResolver;
}

export interface EvalRunSummary {
  readonly soul: SoulMetadata;
  readonly results: readonly EvalResult[];
  readonly tracePath: string;
  readonly cacheDir: string;
  readonly passed: number;
  readonly failed: number;
  readonly cacheHits: number;
}

export function runEval(options: EvalRunOptions): EvalRunSummary {
  const context = createEvalContext(options);
  const results = context.goldens.map((golden, index) => {
    const evaluated = runGolden({
      soul: context.soul,
      golden,
      cache: context.cache,
      sessionId: context.sessionId,
      turnId: `turn-${String(index + 1)}`,
      useCache: options.useCache ?? true,
      scoreOnly: options.scoreOnly ?? false
    });
    context.recorder.append(evaluated.trace);
    return evaluated.result;
  });
  return summarizeRun(context, results);
}

export async function runEvalConcurrent(options: ConcurrentEvalRunOptions): Promise<EvalRunSummary> {
  const context = createEvalContext(options);
  const concurrency = normalizeConcurrency(options.concurrency);
  const evaluated = await mapWithConcurrency(context.goldens, concurrency, async (golden, index) => {
    const input: RunGoldenAsyncInput = {
      soul: context.soul,
      golden,
      cache: context.cache,
      sessionId: context.sessionId,
      turnId: `turn-${String(index + 1)}`,
      useCache: options.useCache ?? true,
      scoreOnly: options.scoreOnly ?? false,
      ...(options.outputResolver === undefined ? {} : { outputResolver: options.outputResolver })
    };
    return runGoldenAsync(input);
  });
  for (const item of evaluated) {
    context.recorder.append(item.trace);
  }
  return summarizeRun(
    context,
    evaluated.map((item) => item.result)
  );
}

interface EvalContext {
  readonly soul: SoulMetadata;
  readonly goldens: readonly GoldenCase[];
  readonly tracePath: string;
  readonly cacheDir: string;
  readonly cache: EvalCache;
  readonly recorder: JsonlTraceRecorder;
  readonly sessionId: string;
}

function createEvalContext(options: EvalRunOptions): EvalContext {
  const soul = loadSoul(options.soulPath);
  const evalDir = options.evalDir ?? defaultEvalDir();
  const tracePath = options.tracePath ?? defaultTracePath(soul.name, evalDir);
  const cacheDir = defaultCacheDir(evalDir);
  const cache = new EvalCache(cacheDir);
  const recorder = new JsonlTraceRecorder(tracePath);
  const goldens = loadGoldensForSoul(soul.name, options.goldensRoot);
  if (goldens.length === 0) throw new Error(`No goldens found for ${soul.name}`);
  return {
    soul,
    goldens,
    tracePath,
    cacheDir,
    cache,
    recorder,
    sessionId: options.sessionId ?? crypto.randomUUID()
  };
}

function summarizeRun(context: EvalContext, results: readonly EvalResult[]): EvalRunSummary {
  return {
    soul: context.soul,
    results,
    tracePath: context.tracePath,
    cacheDir: context.cacheDir,
    passed: results.filter((result) => result.passed).length,
    failed: results.filter((result) => !result.passed).length,
    cacheHits: results.filter((result) => result.cache_hit).length
  };
}

interface RunGoldenInput {
  readonly soul: SoulMetadata;
  readonly golden: GoldenCase;
  readonly cache: EvalCache;
  readonly sessionId: string;
  readonly turnId: string;
  readonly useCache: boolean;
  readonly scoreOnly: boolean;
}

interface RunGoldenAsyncInput extends RunGoldenInput {
  readonly outputResolver?: GoldenOutputResolver;
}

interface EvaluatedGolden {
  readonly result: EvalResult;
  readonly trace: TraceRecord;
}

function runGolden(input: RunGoldenInput): EvaluatedGolden {
  const startedAt = performance.now();
  const prepared = prepareGoldenRun(input, startedAt);
  if (prepared.cached !== null) return prepared.cached;

  const output = prepared.rescoreOutput ?? input.golden.expected_behavior.replay_output;
  return finishGoldenRun(input, prepared.cacheKey, output, startedAt, prepared.traceId);
}

async function runGoldenAsync(input: RunGoldenAsyncInput): Promise<EvaluatedGolden> {
  const startedAt = performance.now();
  const prepared = prepareGoldenRun(input, startedAt);
  if (prepared.cached !== null) return prepared.cached;

  const output = prepared.rescoreOutput ?? await (input.outputResolver?.({
    soul: input.soul,
    golden: input.golden,
    sessionId: input.sessionId,
    turnId: input.turnId
  }) ?? input.golden.expected_behavior.replay_output);
  return finishGoldenRun(input, prepared.cacheKey, output, startedAt, prepared.traceId);
}

interface PreparedGoldenRun {
  readonly cacheKey: string;
  readonly traceId: string;
  readonly cached: EvaluatedGolden | null;
  readonly rescoreOutput: string | null;
}

function prepareGoldenRun(input: RunGoldenInput, startedAt: number): PreparedGoldenRun {
  const toolVersions = toolVersionsForGolden(input.golden);
  const cacheKey = createCacheKey({
    soul_version: input.soul.soul_version,
    input: input.golden.input,
    scorer_version: SCORER_VERSION,
    tool_versions: toolVersions
  });
  const traceId = crypto.randomUUID();
  if (input.scoreOnly) {
    const cachedResult = input.cache.read(cacheKey);
    if (cachedResult === null) {
      throw new Error(`Cannot score-only eval ${input.golden.id}: no cached output for the current cache key.`);
    }
    return { cacheKey, traceId, cached: null, rescoreOutput: cachedResult.output };
  }
  const cached = input.useCache ? input.cache.read(cacheKey) : null;
  if (cached !== null) {
    const result = {
      ...cached,
      cache_hit: true,
      trace_id: traceId,
      session_id: input.sessionId,
      turn_id: input.turnId,
      duration_ms: Math.round(performance.now() - startedAt)
    };
    return {
      cacheKey,
      traceId,
      cached: {
        result,
        trace: traceFromResult(input.soul, input.golden, result, cacheKey)
      },
      rescoreOutput: null
    };
  }
  return { cacheKey, traceId, cached: null, rescoreOutput: null };
}

function finishGoldenRun(
  input: RunGoldenInput,
  cacheKey: string,
  output: string,
  startedAt: number,
  traceId: string
): EvaluatedGolden {
  const score = scoreGolden(input.soul, input.golden, output);
  const result = {
    golden_id: input.golden.id,
    soul_version: input.soul.soul_version,
    input: input.golden.input,
    output,
    passed: score.passed,
    score: score.score,
    details: score.details,
    cache_hit: false,
    trace_id: traceId,
    session_id: input.sessionId,
    turn_id: input.turnId,
    duration_ms: Math.round(performance.now() - startedAt)
  };
  input.cache.write(cacheKey, result);
  return {
    result,
    trace: traceFromResult(input.soul, input.golden, result, cacheKey)
  };
}

function traceFromResult(soul: SoulMetadata, golden: GoldenCase, result: EvalResult, cacheKey: string): TraceRecord {
  return {
    trace_id: result.trace_id,
    session_id: result.session_id,
    turn_id: result.turn_id,
    soul_version: soul.soul_version,
    golden_id: golden.id,
    input: result.input,
    tools_called: golden.allowed_tools,
    output: result.output,
    cost_usd: 0,
    duration_ms: result.duration_ms,
    metric_passed: result.passed,
    replay: {
      mode: "golden-replay",
      scorer_version: SCORER_VERSION,
      cache_key: cacheKey,
      cache_hit: result.cache_hit
    },
    created_at: new Date().toISOString()
  };
}

function toolVersionsForGolden(golden: GoldenCase): JsonObject {
  if (golden.tool_versions !== undefined) return golden.tool_versions;
  return Object.fromEntries(golden.allowed_tools.map((tool) => [tool, "local:v1"]));
}

function normalizeConcurrency(concurrency: number | undefined): number {
  if (concurrency === undefined) return 4;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("concurrency must be a positive integer");
  }
  return concurrency;
}

async function mapWithConcurrency<T, U>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<U>
): Promise<U[]> {
  const results: U[] = new Array<U>(values.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= values.length) return;
      const value = values[index];
      if (value === undefined) return;
      results[index] = await mapper(value, index);
    }
  }
  const workerCount = Math.min(concurrency, values.length);
  await Promise.all(Array.from({ length: workerCount }, async () => worker()));
  return results;
}

export function formatRunSummary(summary: EvalRunSummary): string {
  const lines = [
    `Eval run for ${summary.soul.soul_version}`,
    `Trace: ${summary.tracePath}`,
    `Cache: ${summary.cacheDir}`,
    "",
    "golden | pass | score | cache | details",
    "--- | --- | --- | --- | ---"
  ];
  for (const result of summary.results) {
    const details = result.details.map((detail) => `${detail.criterion}:${detail.passed ? "pass" : "fail"}`).join(", ");
    lines.push(
      `${result.golden_id} | ${result.passed ? "yes" : "no"} | ${result.score.toFixed(2)} | ${
        result.cache_hit ? "hit" : "miss"
      } | ${details}`
    );
  }
  lines.push("");
  lines.push(`Summary: ${String(summary.passed)} passed, ${String(summary.failed)} failed, ${String(summary.cacheHits)} cache hits.`);
  const failures = summary.results.filter((result) => !result.passed);
  if (failures.length > 0) {
    lines.push(`Failures: ${failures.map((result) => result.golden_id).join(", ")}`);
  }
  return lines.join("\n");
}

export function deterministicRunFingerprint(summary: EvalRunSummary): string {
  return stableJson({
    soul_version: summary.soul.soul_version,
    results: summary.results.map((result) => ({
      golden_id: result.golden_id,
      passed: result.passed,
      score: result.score
    }))
  });
}
