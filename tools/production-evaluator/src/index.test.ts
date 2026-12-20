import { describe, expect, it } from "vitest";
import {
  ProductionEvaluatorRunner,
  productionEvaluatorErrorReceipts,
  productionEvaluatorReceipt,
  type TurnEvalResult,
} from "./index.js";

describe("productionEvaluatorErrorReceipts", () => {
  it("turns evaluator failures into stable operational receipts", () => {
    const result: TurnEvalResult = {
      session_id: "session-1",
      turn_id: "turn-2",
      evaluator_count: 2,
      facts_extracted: 0,
      signals_emitted: 0,
      facts: [],
      signals: [],
      errors: [{ name: "topic-extractor", error: "memory unavailable" }],
      wall_time_ms: 7,
    };

    expect(productionEvaluatorErrorReceipts(result)).toEqual([
      {
        kind: "production_evaluator_error",
        status: "failed",
        session_id: "session-1",
        turn_id: "turn-2",
        evaluator: "topic-extractor",
        error: "memory unavailable",
      },
    ]);
  });

  it("returns no receipt for a clean turn", () => {
    const result: TurnEvalResult = {
      session_id: "session-1",
      turn_id: "turn-1",
      evaluator_count: 1,
      facts_extracted: 0,
      signals_emitted: 0,
      facts: [],
      signals: [],
      errors: [],
      wall_time_ms: 2,
    };

    expect(productionEvaluatorErrorReceipts(result)).toEqual([]);
  });

  it("builds one stable receipt for every turn, including partial failures", () => {
    const result: TurnEvalResult = {
      session_id: "session-1",
      turn_id: "turn-2",
      evaluator_count: 2,
      facts_extracted: 3,
      signals_emitted: 4,
      facts: [],
      signals: [],
      errors: [{ name: "topic-extractor", error: "memory unavailable" }],
      wall_time_ms: 7,
    };

    expect(productionEvaluatorReceipt(result)).toEqual({
      kind: "production_evaluator_turn",
      status: "partial",
      session_id: "session-1",
      turn_id: "turn-2",
      evaluator_count: 2,
      facts_extracted: 3,
      signals_emitted: 4,
      error_count: 1,
      wall_time_ms: 7,
    });
  });
});

describe("ProductionEvaluatorRunner session projections", () => {
  it("returns the latest fact for each key in extraction order", async () => {
    const runner = new ProductionEvaluatorRunner([
      {
        name: "fixture",
        description: "emits one changing fact",
        run(ctx) {
          return Promise.resolve({
            facts: [{
              key: "user.preferred_chain",
              value: ctx.output,
              confidence: 0.9,
              source_evaluator: "fixture",
              session_id: ctx.session_id,
              turn_id: ctx.turn_id,
              extracted_at: ctx.completed_at,
            }],
          });
        },
      },
    ]);

    await runner.afterTurn({ input: "", output: "base", session_id: "s", turn_id: "t1", completed_at: "2026-12-19T19:01:00Z" });
    await runner.afterTurn({ input: "", output: "ethereum", session_id: "s", turn_id: "t2", completed_at: "2026-12-19T19:02:00Z" });

    expect(runner.getLatestFactsByKeyForSession("s")).toEqual([
      expect.objectContaining({ key: "user.preferred_chain", value: "ethereum", turn_id: "t2" }),
    ]);
  });

  it("returns an empty projection for an unknown session", () => {
    const runner = new ProductionEvaluatorRunner([]);
    expect(runner.getLatestFactsByKeyForSession("missing")).toEqual([]);
  });
});
