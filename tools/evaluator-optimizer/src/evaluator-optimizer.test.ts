import { describe, expect, it } from "vitest";
import {
  runEvaluatorOptimizer,
  formatResult,
  type EvaluationVerdict,
  type EvaluatorOptimizerResult,
} from "./index.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Always generates a fixed draft, optionally incorporating the critique. */
function makeGenerator(drafts: readonly string[]) {
  let callCount = 0;
  return async ({ round }: { task: string; round: number; prior_draft?: string; critique?: string }) => {
    const draft = drafts[round - 1] ?? drafts[drafts.length - 1] ?? "fallback draft";
    callCount++;
    return { draft };
  };
}

/** Evaluates by checking if the draft includes all required keywords. */
function makeKeywordEvaluator(requiredKeywords: readonly string[]) {
  return ({ draft, criteria }: { draft: string; criteria: readonly string[] }): EvaluationVerdict => {
    const perCriterion = criteria.map((criterion) => {
      const keyword = requiredKeywords.find((kw) => criterion.toLowerCase().includes(kw.toLowerCase()));
      const passed = keyword !== undefined ? draft.toLowerCase().includes(keyword.toLowerCase()) : true;
      return { criterion, passed, note: passed ? "ok" : `missing keyword: ${keyword ?? "?"}` };
    });
    const passed = perCriterion.every((c) => c.passed);
    const failing = perCriterion.filter((c) => !c.passed).map((c) => c.note);
    return {
      passed,
      critique: passed ? "" : `Fix these issues: ${failing.join("; ")}`,
      per_criterion: perCriterion,
    };
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("runEvaluatorOptimizer", () => {
  it("passes on first round when draft meets all criteria", async () => {
    const result = await runEvaluatorOptimizer({
      task: "describe the weather",
      criteria: ["mention sun", "mention temperature"],
      generate: async ({ task }) => ({ draft: `Today is sunny with a temperature of 72 degrees. Task: ${task}` }),
      evaluate: makeKeywordEvaluator(["sun", "temperature"]),
    });

    expect(result.passed).toBe(true);
    expect(result.rounds).toBe(1);
    expect(result.critique_log).toHaveLength(1);
    expect(result.critique_log[0]?.passed).toBe(true);
    expect(result.output).toContain("sunny");
  });

  it("retries with critique injected and passes on round 2", async () => {
    const critiquesReceived: Array<string | undefined> = [];

    const result = await runEvaluatorOptimizer({
      task: "write a haiku",
      criteria: ["mention moon", "mention water"],
      generate: async ({ round, critique }) => {
        critiquesReceived.push(critique);
        if (round === 1) return { draft: "The moon is bright" };
        return { draft: "The moon reflects on still water tonight" };
      },
      evaluate: makeKeywordEvaluator(["moon", "water"]),
    });

    expect(result.passed).toBe(true);
    expect(result.rounds).toBe(2);
    expect(result.critique_log).toHaveLength(2);
    expect(result.critique_log[0]?.passed).toBe(false);
    expect(result.critique_log[1]?.passed).toBe(true);
    // Critique was injected into round 2
    expect(critiquesReceived[1]).toBeDefined();
    expect(critiquesReceived[1]).toContain("water");
  });

  it("exhausts budget and returns best-effort draft with passed: false", async () => {
    const result = await runEvaluatorOptimizer({
      task: "impossible task",
      criteria: ["mention unicorn"],
      max_rounds: 3,
      generate: async ({ round }) => ({ draft: `Round ${String(round)} draft without the magic word` }),
      evaluate: makeKeywordEvaluator(["unicorn"]),
    });

    expect(result.passed).toBe(false);
    expect(result.rounds).toBe(3);
    expect(result.critique_log).toHaveLength(3);
    expect(result.critique_log.every((e) => !e.passed)).toBe(true);
  });

  it("stops immediately when passed on round 1 without consuming remaining budget", async () => {
    let generateCalls = 0;
    let evaluateCalls = 0;

    await runEvaluatorOptimizer({
      task: "easy task",
      criteria: ["mention hello"],
      max_rounds: 5,
      generate: async () => { generateCalls++; return { draft: "Hello world" }; },
      evaluate: () => { evaluateCalls++; return { passed: true, critique: "", per_criterion: [{ criterion: "mention hello", passed: true, note: "ok" }] }; },
    });

    expect(generateCalls).toBe(1);
    expect(evaluateCalls).toBe(1);
  });

  it("never drops critique history — prior_draft is passed on retries", async () => {
    const priorDrafts: Array<string | undefined> = [];

    await runEvaluatorOptimizer({
      task: "accumulate",
      criteria: ["mention all three: red green blue"],
      max_rounds: 3,
      generate: async ({ round, prior_draft, critique }) => {
        priorDrafts.push(prior_draft);
        return { draft: `Round ${String(round)}` };
      },
      evaluate: () => ({ passed: false, critique: "add more colors", per_criterion: [{ criterion: "mention all three: red green blue", passed: false, note: "missing colors" }] }),
    });

    // Round 1 has no prior_draft; rounds 2+ do
    expect(priorDrafts[0]).toBeUndefined();
    expect(priorDrafts[1]).toBe("Round 1");
    expect(priorDrafts[2]).toBe("Round 2");
  });

  it("supports synchronous generate and evaluate functions", async () => {
    const result = await runEvaluatorOptimizer({
      task: "sync test",
      criteria: ["mention sync"],
      generate: ({ task }) => ({ draft: `sync: ${task}` }),
      evaluate: ({ draft }) => ({
        passed: draft.includes("sync"),
        critique: "",
        per_criterion: [{ criterion: "mention sync", passed: draft.includes("sync"), note: "ok" }],
      }),
    });

    expect(result.passed).toBe(true);
    expect(result.rounds).toBe(1);
  });

  it("respects max_rounds: 1 — no retry even if failed", async () => {
    const result = await runEvaluatorOptimizer({
      task: "one shot",
      criteria: ["mention impossible keyword xyz123"],
      max_rounds: 1,
      generate: async () => ({ draft: "just a plain draft" }),
      evaluate: () => ({ passed: false, critique: "missing xyz123", per_criterion: [{ criterion: "mention impossible keyword xyz123", passed: false, note: "missing" }] }),
    });

    expect(result.passed).toBe(false);
    expect(result.rounds).toBe(1);
    expect(result.critique_log).toHaveLength(1);
  });

  describe("validation", () => {
    it("throws on empty task", async () => {
      await expect(
        runEvaluatorOptimizer({ task: "  ", criteria: ["x"], generate: async () => ({ draft: "" }), evaluate: () => ({ passed: true, critique: "", per_criterion: [] }) })
      ).rejects.toThrow("task must not be empty");
    });

    it("throws on empty criteria", async () => {
      await expect(
        runEvaluatorOptimizer({ task: "t", criteria: [], generate: async () => ({ draft: "" }), evaluate: () => ({ passed: true, critique: "", per_criterion: [] }) })
      ).rejects.toThrow("at least one");
    });

    it("throws on criteria over 10 items", async () => {
      const criteria = Array.from({ length: 11 }, (_, i) => `criterion ${String(i)}`);
      await expect(
        runEvaluatorOptimizer({ task: "t", criteria, generate: async () => ({ draft: "" }), evaluate: () => ({ passed: true, critique: "", per_criterion: [] }) })
      ).rejects.toThrow("exceed 10");
    });

    it("throws on max_rounds out of range", async () => {
      await expect(
        runEvaluatorOptimizer({ task: "t", criteria: ["x"], max_rounds: 6, generate: async () => ({ draft: "" }), evaluate: () => ({ passed: true, critique: "", per_criterion: [] }) })
      ).rejects.toThrow("between 1 and 5");
    });
  });
});

describe("formatResult", () => {
  it("produces a human-readable summary for a passing result", async () => {
    const result = await runEvaluatorOptimizer({
      task: "test format",
      criteria: ["mention format"],
      generate: async () => ({ draft: "Formatted output mentioning format and more." }),
      evaluate: ({ draft }) => ({
        passed: draft.includes("format"),
        critique: "",
        per_criterion: [{ criterion: "mention format", passed: true, note: "ok" }],
      }),
    });

    const summary = formatResult(result);
    expect(summary).toContain("PASSED");
    expect(summary).toContain("Round 1");
    expect(summary).toContain("Formatted output");
  });

  it("shows critique in the summary for a failing run", async () => {
    const result = await runEvaluatorOptimizer({
      task: "fail test",
      criteria: ["mention magic"],
      max_rounds: 2,
      generate: async ({ round }) => ({ draft: `Draft round ${String(round)} without it` }),
      evaluate: () => ({ passed: false, critique: "add the magic word", per_criterion: [{ criterion: "mention magic", passed: false, note: "missing magic" }] }),
    });

    const summary = formatResult(result);
    expect(summary).toContain("FAILED");
    expect(summary).toContain("add the magic word");
  });
});
