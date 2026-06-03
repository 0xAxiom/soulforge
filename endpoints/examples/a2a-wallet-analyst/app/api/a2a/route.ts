export const runtime = "edge";

import {
  a2aRpcError,
  a2aRpcSuccess,
  createA2ATask,
  createFailedA2ATask,
  parseA2ARequest,
} from "../../../src/a2a";
import { extractAddress, profileWallet } from "../../../src/wallet";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(a2aRpcError(null, -32700, "Parse error"), { status: 400 });
  }

  const parsed = parseA2ARequest(body);
  if (!parsed.ok) {
    return Response.json(a2aRpcError(null, parsed.errorCode, parsed.errorMessage), { status: 400 });
  }

  const { rpcId, params } = parsed;
  const taskId = params.message.taskId ?? crypto.randomUUID();
  const contextId = params.message.contextId ?? crypto.randomUUID();

  // Extract wallet address from the message text parts
  const messageText = params.message.parts
    .filter((p) => p.kind === "text" && p.text)
    .map((p) => p.text)
    .join(" ");

  const address = extractAddress(messageText);
  if (!address) {
    const task = createFailedA2ATask(
      taskId,
      contextId,
      "No wallet address found. Include a 0x… address (40 hex chars) in your message."
    );
    return Response.json(a2aRpcSuccess(rpcId, task));
  }

  const result = await profileWallet(address, {
    rpcUrl: process.env.RPC_URL ?? "https://mainnet.base.org",
    timeoutMs: 8_000,
  });

  if (!result.ok) {
    const task = createFailedA2ATask(taskId, contextId, `Wallet lookup failed: ${result.error}`);
    return Response.json(a2aRpcSuccess(rpcId, task));
  }

  const task = createA2ATask(taskId, contextId, result.profile as unknown as Record<string, unknown>);
  return Response.json(a2aRpcSuccess(rpcId, task));
}
