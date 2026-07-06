import type { A2AJsonRpcRequest, A2ASendMessageParams, A2ATask } from "./a2a.js";
import { A2AJsonRpcRequestSchema, A2ATaskSchema, a2aRpcError, a2aRpcSuccess, parseA2ARequest } from "./a2a.js";

export interface A2AHandlerContext {
  rpc: A2AJsonRpcRequest;
  params: A2ASendMessageParams;
}

export interface A2AHandlerReceipt {
  ok: boolean;
  method: string;
  rpc_id: string | number | null;
  status: number;
  code?: number;
  message?: string;
  task_id?: string;
  context_id?: string;
}

export type A2AMessageHandler = (context: A2AHandlerContext) => A2ATask | Promise<A2ATask>;

export interface A2AJsonRpcHandlerResult {
  status: number;
  body: unknown;
  receipt: A2AHandlerReceipt;
}

function rpcIdFromBody(body: unknown): string | number | null {
  const parsed = A2AJsonRpcRequestSchema.safeParse(body);
  return parsed.success ? parsed.data.id : null;
}

function methodFromBody(body: unknown): string {
  const parsed = A2AJsonRpcRequestSchema.safeParse(body);
  return parsed.success ? parsed.data.method : "unknown";
}

function errorResult(
  body: unknown,
  status: number,
  code: number,
  message: string
): A2AJsonRpcHandlerResult {
  const id = rpcIdFromBody(body);
  return {
    status,
    body: a2aRpcError(id, code, message),
    receipt: {
      ok: false,
      method: methodFromBody(body),
      rpc_id: id,
      status,
      code,
      message,
    },
  };
}

/**
 * Validate an A2A JSON-RPC `message/send` envelope, run the task handler, and
 * wrap the result in a JSON-RPC response plus an observability-ready receipt.
 *
 * The handler only runs after the envelope and params pass validation. Handler
 * exceptions become `-32603` JSON-RPC errors, so endpoints fail closed instead
 * of leaking framework stack traces or returning freeform JSON.
 */
export async function handleA2AJsonRpc(
  body: unknown,
  handler: A2AMessageHandler
): Promise<A2AJsonRpcHandlerResult> {
  const parsed = parseA2ARequest(body);

  if (!parsed.ok) {
    const status = parsed.errorCode === -32601 ? 404 : parsed.errorCode === -32602 ? 400 : 400;
    return errorResult(body, status, parsed.errorCode, parsed.errorMessage);
  }

  try {
    const task = A2ATaskSchema.parse(await handler({ rpc: parsed.rpc, params: parsed.params }));
    return {
      status: 200,
      body: a2aRpcSuccess(parsed.rpc.id, task),
      receipt: {
        ok: true,
        method: parsed.rpc.method,
        rpc_id: parsed.rpc.id,
        status: 200,
        task_id: task.id,
        context_id: task.contextId,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unhandled A2A handler failure";
    return {
      status: 500,
      body: a2aRpcError(parsed.rpc.id, -32603, "Internal error"),
      receipt: {
        ok: false,
        method: parsed.rpc.method,
        rpc_id: parsed.rpc.id,
        status: 500,
        code: -32603,
        message,
      },
    };
  }
}
