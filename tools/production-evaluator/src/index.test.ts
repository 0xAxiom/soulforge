import { describe, expect, it } from "vitest";
import {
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
