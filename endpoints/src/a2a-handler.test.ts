import { describe, expect, it } from "vitest";
import { createA2ATask } from "./a2a.js";
import { handleA2AJsonRpc } from "./a2a-handler.js";

const validBody = {
  jsonrpc: "2.0",
  id: "rpc-1",
  method: "message/send",
  params: {
    message: {
      messageId: "msg-1",
      role: "user",
      parts: [{ kind: "text", text: "profile 0xabc" }],
      contextId: "ctx-1",
    },
  },
} as const;

describe("handleA2AJsonRpc", () => {
  it("runs the handler only after validation and wraps a completed task", async () => {
    let calls = 0;
    const result = await handleA2AJsonRpc(validBody, ({ params }) => {
      calls += 1;
      return createA2ATask("task-1", params.message.contextId ?? "ctx-fallback", {
        summary: "wallet looks active",
      });
    });

    expect(calls).toBe(1);
    expect(result.status).toBe(200);
    expect(result.receipt).toMatchObject({
      ok: true,
      method: "message/send",
      rpc_id: "rpc-1",
      task_id: "task-1",
      context_id: "ctx-1",
    });
    expect(result.body).toMatchObject({
      jsonrpc: "2.0",
      id: "rpc-1",
      result: {
        id: "task-1",
        contextId: "ctx-1",
        status: { state: "completed" },
      },
    });
  });

  it("rejects unsupported methods without running the handler", async () => {
    let calls = 0;
    const result = await handleA2AJsonRpc(
      { ...validBody, id: 7, method: "tasks/get" },
      () => {
        calls += 1;
        return createA2ATask("task-never", "ctx", {});
      }
    );

    expect(calls).toBe(0);
    expect(result.status).toBe(404);
    expect(result.receipt).toMatchObject({
      ok: false,
      method: "tasks/get",
      rpc_id: 7,
      code: -32601,
    });
    expect(result.body).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32601, message: "Method not found: tasks/get" },
    });
  });

  it("fails closed when params are malformed", async () => {
    let calls = 0;
    const result = await handleA2AJsonRpc(
      { jsonrpc: "2.0", id: "bad", method: "message/send", params: { message: { role: "user" } } },
      () => {
        calls += 1;
        return createA2ATask("task-never", "ctx", {});
      }
    );

    expect(calls).toBe(0);
    expect(result.status).toBe(400);
    expect(result.receipt).toMatchObject({ ok: false, code: -32602, rpc_id: "bad" });
  });

  it("converts handler exceptions into JSON-RPC internal errors with receipts", async () => {
    const result = await handleA2AJsonRpc(validBody, () => {
      throw new Error("wallet provider timed out");
    });

    expect(result.status).toBe(500);
    expect(result.body).toEqual({
      jsonrpc: "2.0",
      id: "rpc-1",
      error: { code: -32603, message: "Internal error" },
    });
    expect(result.receipt).toMatchObject({
      ok: false,
      method: "message/send",
      rpc_id: "rpc-1",
      code: -32603,
      message: "wallet provider timed out",
    });
  });
});
