import { describe, expect, it } from "vitest";
import type { AgenticLoopHandler, AgenticToolCall } from "./agentic-loop.js";
import { runAgenticEndpointLoop } from "./agentic-loop.js";

const fixedClock = (): Date => new Date("2026-08-08T14:00:00.000Z");

describe("runAgenticEndpointLoop", () => {
  it("executes structured tool calls then resumes to final output", async () => {
    const handler: AgenticLoopHandler = ({ tool_results }) => {
      if (tool_results.length === 0) {
        return {
          tool_calls: [
            { id: "call-1", name: "lookup", input: { query: "soulforge" } },
          ],
        };
      }
      return { final: true, output: { answer: `used ${tool_results[0]?.output_summary ?? "nothing"}` } };
    };

    const result = await runAgenticEndpointLoop(
      { question: "what is soulforge?" },
      handler,
      (call: AgenticToolCall) => ({ call_id: call.id, name: call.name, ok: true, output_summary: "lookup receipt" }),
      { traceId: "trace-agentic", now: fixedClock }
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe("completed");
    expect(result.output).toEqual({ answer: "used lookup receipt" });
    expect(result.receipt.tool_call_count).toBe(1);
    expect(result.receipt.final_output_hash).toHaveLength(64);
  });

  it("fails closed before tool execution when handler emits malformed calls", async () => {
    let executed = false;

    const malformedHandler: AgenticLoopHandler = () => ({
      tool_calls: [{ id: "", name: "lookup", input: {} }],
    });

    const result = await runAgenticEndpointLoop(
      { question: "bad" },
      malformedHandler,
      () => {
        executed = true;
        return { call_id: "bad", name: "lookup", ok: true, output_summary: "should not run" };
      },
      { now: fixedClock }
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("invalid_response");
    expect(executed).toBe(false);
    expect(result.receipt.message).toContain("valid tool calls");
  });

  it("detects tool results that do not answer the planned call", async () => {
    const result = await runAgenticEndpointLoop(
      { question: "mismatch" },
      () => ({ tool_calls: [{ id: "call-1", name: "lookup", input: {} }] }),
      () => ({ call_id: "call-2", name: "lookup", ok: true, output_summary: "wrong call" }),
      { now: fixedClock }
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("tool_error");
    expect(result.receipt.message).toContain("call-1");
  });

  it("returns a replayable max-iteration receipt instead of spinning", async () => {
    const result = await runAgenticEndpointLoop(
      { question: "loop" },
      ({ iteration }) => ({ tool_calls: [{ id: `call-${String(iteration)}`, name: "lookup", input: { iteration } }] }),
      (call) => ({ call_id: call.id, name: call.name, ok: true, output_summary: "still looping" }),
      { maxIterations: 2, now: fixedClock }
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("max_iterations");
    expect(result.receipt.iterations).toBe(2);
    expect(result.receipt.tool_result_count).toBe(2);
  });
});
