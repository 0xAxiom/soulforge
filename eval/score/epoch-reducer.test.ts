import { describe, expect, it } from "vitest";
import type { EvalResult } from "../src/types.js";
import { epochReduce, epochReduceWithReport } from "./epoch-reducer.js";

function result(golden_id: string, score: number, passed = score >= 0.7): EvalResult {
  return {
    golden_id,
    soul_version: "test.v1",
    input: `input ${golden_id}`,
    output: `output ${golden_id}`,
    passed,
    score,
    details: [],
    cache_hit: false,
    trace_id: `trace-${golden_id}`,
    session_id: "session-1",
    turn_id: "turn-1",
    duration_ms: 10
  };
}

describe("epochReduce", () => {
  it("reduces scores by mean and strict pass majority", () => {
    const reduced = epochReduce([
      [result("a", 1), result("b", 0.2, false)],
      [result("a", 0.5, false), result("b", 0.8, true)],
      [result("a", 1), result("b", 0.9, true)]
    ]);

    expect(reduced).toHaveLength(2);
    expect(reduced[0]!.golden_id).toBe("a");
    expect(reduced[0]!.score).toBeCloseTo(0.8333, 4);
    expect(reduced[0]!.passed).toBe(true);
    expect(reduced[1]!.score).toBeCloseTo(0.6333, 4);
    expect(reduced[1]!.passed).toBe(true);
  });

  it("aligns runs by golden_id instead of array position", () => {
    const reduced = epochReduce(
      [
        [result("a", 0.2, false), result("b", 0.8, true)],
        [result("b", 1, true), result("a", 0.4, false)]
      ],
      { reducer: "median" }
    );

    expect(reduced.map((r) => r.golden_id)).toEqual(["a", "b"]);
    expect(reduced[0]!.score).toBeCloseTo(0.3);
    expect(reduced[1]!.score).toBeCloseTo(0.9);
  });

  it("reports variance and appends an epoch_reduction detail", () => {
    const report = epochReduceWithReport(
      [
        [result("stable", 0.8), result("swingy", 0.1, false)],
        [result("stable", 0.82), result("swingy", 0.9, true)],
        [result("stable", 0.78), result("swingy", 0.2, false)]
      ],
      { reducer: "mean" }
    );

    expect(report.summaries[0]!.variance).toBeLessThan(report.summaries[1]!.variance);
    expect(report.results[0]!.details.at(-1)?.criterion).toBe("epoch_reduction");
    expect(report.results[1]!.passed).toBe(false);
  });

  it("supports conservative and robust reducers", () => {
    const runs = [
      [result("x", 0.1, false)],
      [result("x", 0.7, true)],
      [result("x", 0.8, true)],
      [result("x", 0.9, true)],
      [result("x", 1, true)]
    ];

    expect(epochReduce(runs, { reducer: "min" })[0]!.score).toBe(0.1);
    expect(epochReduce(runs, { reducer: "max" })[0]!.score).toBe(1);
    expect(epochReduce(runs, { reducer: "trimmed_mean", trimFraction: 0.2 })[0]!.score).toBeCloseTo(0.8);
  });

  it("throws when epochs contain missing or unexpected goldens", () => {
    expect(() => epochReduce([[result("a", 1)], [result("b", 1)]])).toThrow(/missing golden_id a/);
    expect(() => epochReduce([[result("a", 1)], [result("a", 1), result("b", 1)]])).toThrow(/unexpected golden_id b/);
  });
});
