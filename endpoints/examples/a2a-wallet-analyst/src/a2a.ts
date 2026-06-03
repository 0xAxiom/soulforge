/**
 * Minimal A2A protocol helpers — inlined from endpoints/src/a2a.ts.
 *
 * Self-contained so this example Next.js app needs no monorepo path imports.
 * The canonical source lives at ../../src/a2a.ts; keep in sync if extending.
 */

// ── Agent Card ─────────────────────────────────────────────────────────────

export interface A2ASkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples: string[];
  inputModes: ("text" | "data" | "file")[];
  outputModes: ("text" | "data" | "file")[];
}

export interface A2AAgentCard {
  id: string;
  name: string;
  description: string;
  url: string;
  version: string;
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  skills: A2ASkill[];
  defaultInputMode: "text" | "data" | "file";
  defaultOutputMode: "text" | "data" | "file";
  publisher?: { name: string; url?: string };
}

// ── Task shapes ────────────────────────────────────────────────────────────

export type A2ATaskState = "submitted" | "working" | "completed" | "failed" | "input_required" | "canceled";

export interface A2APart {
  kind: "text" | "data" | "file";
  text?: string;
  data?: Record<string, unknown>;
}

export interface A2AArtifact {
  artifactId: string;
  name?: string;
  parts: A2APart[];
}

export interface A2ATask {
  id: string;
  contextId: string;
  status: { state: A2ATaskState; message?: { messageId: string; role: "agent"; parts: A2APart[] } };
  artifacts: A2AArtifact[];
}

// ── JSON-RPC request shape ─────────────────────────────────────────────────

export interface A2AMessage {
  messageId: string;
  role: "user" | "agent";
  parts: A2APart[];
  contextId?: string;
  taskId?: string;
}

export interface A2ASendMessageParams {
  message: A2AMessage;
  configuration?: { acceptedOutputModes?: string[] };
}

// ── Builders ───────────────────────────────────────────────────────────────

export function createA2ATask(
  taskId: string,
  contextId: string,
  result: Record<string, unknown>
): A2ATask {
  return {
    id: taskId,
    contextId,
    status: { state: "completed" },
    artifacts: [
      {
        artifactId: crypto.randomUUID(),
        name: "result",
        parts: [{ kind: "data", data: result }],
      },
    ],
  };
}

export function createFailedA2ATask(taskId: string, contextId: string, reason: string): A2ATask {
  return {
    id: taskId,
    contextId,
    status: {
      state: "failed",
      message: {
        messageId: crypto.randomUUID(),
        role: "agent",
        parts: [{ kind: "text", text: reason }],
      },
    },
    artifacts: [],
  };
}

export function a2aRpcSuccess(id: string | number, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

export function a2aRpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function parseA2ARequest(body: unknown):
  | { ok: true; rpcId: string | number; params: A2ASendMessageParams }
  | { ok: false; errorCode: number; errorMessage: string } {
  if (typeof body !== "object" || body === null) {
    return { ok: false, errorCode: -32700, errorMessage: "Parse error" };
  }
  const b = body as Record<string, unknown>;
  if (b["jsonrpc"] !== "2.0" || typeof b["id"] === "undefined") {
    return { ok: false, errorCode: -32700, errorMessage: "Parse error" };
  }
  if (b["method"] !== "message/send") {
    return { ok: false, errorCode: -32601, errorMessage: `Method not found: ${String(b["method"])}` };
  }
  const params = b["params"] as Record<string, unknown> | undefined;
  if (!params || typeof params["message"] !== "object") {
    return { ok: false, errorCode: -32602, errorMessage: "Invalid params: message required" };
  }
  return {
    ok: true,
    rpcId: b["id"] as string | number,
    params: params as unknown as A2ASendMessageParams,
  };
}

// ── Agent Card builder from manifest ──────────────────────────────────────

interface ManifestRoute {
  path: string;
  description: string;
  auth: "free" | "x402" | "api-key" | "webhook";
}

interface Manifest {
  name: string;
  version: string;
  description: string;
  routes: readonly ManifestRoute[];
  publisher?: { name: string; url?: string };
}

export function agentCardFromManifest(manifest: Manifest, baseUrl: string): A2AAgentCard {
  const skills: A2ASkill[] = manifest.routes.map((r) => {
    const id = r.path.replace(/^\//, "").replace(/\//g, "-") || "root";
    const tags: string[] = [];
    if (r.auth === "x402") tags.push("x402-gated");
    if (r.auth === "api-key") tags.push("api-key-gated");
    return {
      id,
      name: id,
      description: r.description,
      tags,
      examples: [],
      inputModes: ["text"],
      outputModes: ["data"],
    };
  });

  return {
    id: manifest.name.toLowerCase().replace(/\s+/g, "-"),
    name: manifest.name,
    description: manifest.description,
    url: baseUrl,
    version: manifest.version,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    skills,
    defaultInputMode: "text",
    defaultOutputMode: "data",
    publisher: manifest.publisher,
  };
}
