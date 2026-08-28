import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { EndpointValidationRetryHandler } from "./validation-retry.js";
import { runValidatedEndpointHandler } from "./validation-retry.js";

const fixedClock = (): Date => new Date("2026-08-27T14:00:00.000Z");
const OutputSchema = z.object({ answer: z.string().min(1), citations: z.array(z.string()).min(1) });

describe("runValidatedEndpointHandler", () => {
  it("retries malformed output with schema feedback and returns typed output", async () => {
    const attempts: string[] = [];
    const handler: EndpointValidationRetryHandler = ({ attempt, feedback }) => {
      attempts.push(feedback ?? "initial");
      if (attempt === 1) return { answer: "SoulForge is primitives." };
      return { answer: "SoulForge is primitives.", citations: ["README.md"] };
    };

    const result = await runValidatedEndpointHandler({ question: "what is SoulForge?" }, handler, {
      outputSchema: OutputSchema,
      maxAttempts: 2,
      traceId: "trace-validation",
      now: fixedClock,
    });

    if (result.status !== "completed") throw new Error("expected completed result");
    expect(result.output).toEqual({ answer: "SoulForge is primitives.", citations: ["README.md"] });
    expect(attempts[1]).toContain("citations");
    expect(result.receipt.attempts).toBe(2);
    expect(result.receipt.attempt_receipts[0]).toEqual({ attempt: 1, ok: false, issue_count: 1 });
    expect(result.receipt.attempt_receipts[1]?.attempt).toBe(2);
    expect(result.receipt.attempt_receipts[1]?.ok).toBe(true);
    expect(result.receipt.attempt_receipts[1]?.issue_count).toBe(0);
    expect(result.receipt.attempt_receipts[1]?.output_hash).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("fails closed when retry budget is exhausted", async () => {
    const result = await runValidatedEndpointHandler(
      { question: "unsupported" },
      () => ({ answer: "still missing citations" }),
      { outputSchema: OutputSchema, maxAttempts: 2, now: fixedClock }
    );

    if (result.status !== "max_attempts") throw new Error("expected max_attempts result");
    expect(result.issues[0]?.path).toBe("citations");
    expect(result.receipt.validation_issue_count).toBe(1);
    expect(result.receipt.final_output_hash).toBeUndefined();
  });

  it("stops on handler errors without leaking raw output", async () => {
    const result = await runValidatedEndpointHandler(
      { question: "boom" },
      () => { throw new Error("provider unavailable"); },
      { outputSchema: OutputSchema, now: fixedClock }
    );

    expect(result.status).toBe("handler_error");
    expect(result.receipt.message).toBe("provider unavailable");
    expect(result.receipt.attempt_receipts).toEqual([]);
  });

  it("rejects invalid retry options before handler execution", async () => {
    let executed = false;
    const result = await runValidatedEndpointHandler(
      { question: "bad config" },
      () => {
        executed = true;
        return { answer: "nope", citations: ["x"] };
      },
      { outputSchema: OutputSchema, maxAttempts: 0, now: fixedClock }
    );

    if (result.status !== "invalid_options") throw new Error("expected invalid_options result");
    expect(executed).toBe(false);
    expect(result.issues[0]?.path).toBe("maxAttempts");
  });
});
