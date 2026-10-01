/**
 * A2A (Agent2Agent) protocol typed contracts for soulforge endpoints.
 *
 * Implements the A2A v1 specification shapes as Zod schemas + TypeScript types,
 * plus a builder that converts a soulforge EndpointManifestContract into a
 * conformant AgentCard — so any soulforge endpoint can expose itself as an
 * A2A-discoverable agent without hand-writing the card.
 *
 * Spec: https://a2a-protocol.org/latest/specification/
 * Research: research/2026-05-25-a2a-protocol.md
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import type { EndpointManifestContract, EndpointRouteContract } from "./contracts.js";

// ── Parts ──────────────────────────────────────────────────────────────────

export const A2APartKindSchema = z.enum(["text", "data", "file"]);
export type A2APartKind = z.infer<typeof A2APartKindSchema>;

export const A2APartSchema = z
  .object({
    kind: A2APartKindSchema,
    text: z.string().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    file: z
      .object({
        name: z.string().min(1),
        mimeType: z.string().min(1),
        bytes: z.string().min(1),
      })
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((part, ctx) => {
    if (part.kind === "text" && part.text === undefined) {
      ctx.addIssue({ code: "custom", path: ["text"], message: 'text parts must include a "text" field' });
    }
    if (part.kind === "data" && part.data === undefined) {
      ctx.addIssue({ code: "custom", path: ["data"], message: 'data parts must include a "data" field' });
    }
    if (part.kind === "file" && part.file === undefined) {
      ctx.addIssue({ code: "custom", path: ["file"], message: 'file parts must include a "file" field' });
    }
  });

export type A2APart = z.infer<typeof A2APartSchema>;

// ── Artifacts ─────────────────────────────────────────────────────────────

export const A2AArtifactSchema = z.object({
  artifactId: z.string().min(1),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  parts: z.array(A2APartSchema).min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type A2AArtifact = z.infer<typeof A2AArtifactSchema>;

// ── Messages ──────────────────────────────────────────────────────────────

export const A2AMessageRoleSchema = z.enum(["user", "agent"]);
export type A2AMessageRole = z.infer<typeof A2AMessageRoleSchema>;

export const A2AMessageSchema = z.object({
  messageId: z.string().min(1),
  role: A2AMessageRoleSchema,
  parts: z.array(A2APartSchema).min(1),
  contextId: z.string().optional(),
  taskId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type A2AMessage = z.infer<typeof A2AMessageSchema>;

// ── Task states ────────────────────────────────────────────────────────────

export const A2ATaskStateSchema = z.enum([
  "submitted",
  "working",
  "input_required",
  "completed",
  "failed",
  "canceled",
]);
export type A2ATaskState = z.infer<typeof A2ATaskStateSchema>;

export const A2ATaskStatusSchema = z.object({
  state: A2ATaskStateSchema,
  message: A2AMessageSchema.optional(),
  timestamp: z.string().optional(),
});

export type A2ATaskStatus = z.infer<typeof A2ATaskStatusSchema>;

export const A2ATaskSchema = z.object({
  id: z.string().min(1),
  contextId: z.string().min(1),
  status: A2ATaskStatusSchema,
  artifacts: z.array(A2AArtifactSchema).default([]),
  history: z.array(A2AMessageSchema).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type A2ATask = z.infer<typeof A2ATaskSchema>;

// ── JSON-RPC envelope ─────────────────────────────────────────────────────

export const A2AJsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  method: z.string().min(1),
  params: z.unknown(),
});

export type A2AJsonRpcRequest = z.infer<typeof A2AJsonRpcRequestSchema>;

export const A2ASendMessageParamsSchema = z.object({
  message: A2AMessageSchema,
  configuration: z
    .object({
      acceptedOutputModes: z.array(z.string()).optional(),
    })
    .optional(),
});

export type A2ASendMessageParams = z.infer<typeof A2ASendMessageParamsSchema>;

// ── Skills ────────────────────────────────────────────────────────────────

export const A2ASkillSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string()).default([]),
  examples: z.array(z.string()).default([]),
  inputModes: z.array(z.enum(["text", "data", "file"])).default(["text"]),
  outputModes: z.array(z.enum(["text", "data", "file"])).default(["data"]),
});

export type A2ASkill = z.infer<typeof A2ASkillSchema>;

// ── Agent Card ────────────────────────────────────────────────────────────

export const A2ACapabilitiesSchema = z.object({
  streaming: z.boolean().default(false),
  pushNotifications: z.boolean().default(false),
  stateTransitionHistory: z.boolean().default(false),
});

export type A2ACapabilities = z.infer<typeof A2ACapabilitiesSchema>;

export const A2ASecuritySchemeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("apiKey"),
    in: z.enum(["header", "query"]),
    name: z.string().min(1),
    description: z.string().optional(),
  }),
  z.object({
    type: z.literal("x402"),
    description: z.string().optional(),
  }),
  z.object({
    type: z.literal("none"),
  }),
]);

export type A2ASecurityScheme = z.infer<typeof A2ASecuritySchemeSchema>;

export const A2AAgentCardSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  url: z.string().min(1),
  version: z.string().min(1),
  capabilities: A2ACapabilitiesSchema,
  skills: z.array(A2ASkillSchema).min(1),
  securitySchemes: z.record(z.string(), A2ASecuritySchemeSchema).optional(),
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  defaultInputMode: z.enum(["text", "data", "file"]).default("text"),
  defaultOutputMode: z.enum(["text", "data", "file"]).default("data"),
  publisher: z
    .object({
      name: z.string().min(1),
      url: z.string().optional(),
    })
    .optional(),
});

export type A2AAgentCard = z.infer<typeof A2AAgentCardSchema>;

// ── Builder: manifest → AgentCard ─────────────────────────────────────────

export interface AgentCardFromManifestOptions {
  /** Base URL where the agent is deployed. No trailing slash. */
  baseUrl: string;
  /** Override the agent id (default: manifest.name). */
  agentId?: string;
  /** Whether the endpoint exposes SSE streaming (default: false). */
  streaming?: boolean;
  /** Extra tags to attach to all skills derived from routes. */
  extraTags?: readonly string[];
}

function routeToSkill(route: EndpointRouteContract, extraTags: readonly string[]): A2ASkill {
  const id = route.path.replace(/^\//, "").replace(/\//g, "-") || "root";
  const outputMode: "text" | "data" = "data";
  const inputMode: "text" | "data" = route.method === "GET" ? "text" : "data";

  const tags: string[] = [...extraTags];
  if (route.auth === "x402") tags.push("x402-gated");
  if (route.auth === "api-key") tags.push("api-key-gated");
  if (route.side_effects.length > 0) tags.push("has-side-effects");

  return A2ASkillSchema.parse({
    id,
    name: id,
    description: route.description,
    tags,
    examples: [],
    inputModes: [inputMode],
    outputModes: [outputMode],
  });
}

function manifestSecurityScheme(
  routes: readonly EndpointRouteContract[]
): Record<string, A2ASecurityScheme> | undefined {
  const hasX402 = routes.some((r) => r.auth === "x402");
  const hasApiKey = routes.some((r) => r.auth === "api-key");

  if (!hasX402 && !hasApiKey) return undefined;

  const schemes: Record<string, A2ASecurityScheme> = {};
  if (hasApiKey) {
    schemes["apiKey"] = {
      type: "apiKey",
      in: "header",
      name: "Authorization",
      description: "Bearer <your-api-key>",
    };
  }
  if (hasX402) {
    schemes["x402"] = { type: "x402", description: "Per-call USDC payment on Base" };
  }
  return schemes;
}

/**
 * Convert a soulforge `EndpointManifestContract` into a conformant A2A AgentCard.
 *
 * Each route in the manifest becomes one A2A skill. Auth metadata is reflected
 * in the security schemes. The card is ready to serve at `GET /.well-known/agent.json`.
 *
 * @example
 * ```ts
 * import { agentCardFromManifest } from "./endpoints/src/a2a.js";
 *
 * const card = agentCardFromManifest(manifest, {
 *   baseUrl: "https://my-agent.vercel.app",
 * });
 * // → serve at GET /.well-known/agent.json
 * ```
 */
export function agentCardFromManifest(
  manifest: EndpointManifestContract,
  opts: AgentCardFromManifestOptions
): A2AAgentCard {
  const extraTags = opts.extraTags ?? [];
  const skills = manifest.routes.map((r) => routeToSkill(r, extraTags));
  const securitySchemes = manifestSecurityScheme(manifest.routes);

  const hasApiKey = manifest.routes.some((r) => r.auth === "api-key");
  const hasX402 = manifest.routes.some((r) => r.auth === "x402");
  const security: Array<Record<string, string[]>> = [];
  if (hasApiKey) security.push({ apiKey: [] });
  if (hasX402) security.push({ x402: [] });

  return A2AAgentCardSchema.parse({
    id: opts.agentId ?? manifest.name,
    name: manifest.name,
    description: manifest.description,
    url: opts.baseUrl,
    version: manifest.version,
    capabilities: {
      streaming: opts.streaming ?? false,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    skills,
    securitySchemes: securitySchemes ?? undefined,
    security: security.length > 0 ? security : undefined,
    defaultInputMode: "text",
    defaultOutputMode: "data",
    publisher: manifest.publisher,
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────

export interface CreateA2ATaskOptions {
  /** Stable artifact id override. Defaults to a deterministic hash of task/context/result. */
  artifactId?: string;
  /** Human-readable artifact name. Defaults to `result`. */
  artifactName?: string;
  /** Optional artifact description for downstream artifact handoff. */
  artifactDescription?: string;
  /** Optional artifact metadata. */
  metadata?: Record<string, unknown>;
}

export interface CreateFailedA2ATaskOptions {
  /** Stable failure status message id override. Defaults to a deterministic hash of task/context/reason. */
  messageId?: string;
  /** Optional task metadata for replay/debug handoff. */
  metadata?: Record<string, unknown>;
}

function stableJson(value: unknown): string {
  if (value === undefined) return '"__undefined__"';
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
}

function stableA2AId(prefix: string, payload: unknown): string {
  return `${prefix}-${createHash("sha256").update(stableJson(payload)).digest("hex").slice(0, 16)}`;
}

/** Create a completed A2A Task from a structured result object with replay-stable artifact ids. */
export function createA2ATask(
  taskId: string,
  contextId: string,
  result: Record<string, unknown>,
  options: CreateA2ATaskOptions = {}
): A2ATask {
  const artifactId = options.artifactId ?? stableA2AId("artifact", { contextId, result, taskId });
  return A2ATaskSchema.parse({
    id: taskId,
    contextId,
    status: { state: "completed" },
    artifacts: [
      {
        artifactId,
        name: options.artifactName ?? "result",
        description: options.artifactDescription,
        parts: [{ kind: "data", data: result }],
        metadata: options.metadata,
      },
    ],
  });
}

/** Create a failed A2A Task with an error message and replay-stable message id. */
export function createFailedA2ATask(
  taskId: string,
  contextId: string,
  reason: string,
  options: CreateFailedA2ATaskOptions = {}
): A2ATask {
  const messageId = options.messageId ?? stableA2AId("message", { contextId, reason, taskId });
  return A2ATaskSchema.parse({
    id: taskId,
    contextId,
    status: {
      state: "failed",
      message: {
        messageId,
        role: "agent",
        parts: [{ kind: "text", text: reason }],
      },
    },
    artifacts: [],
    metadata: options.metadata,
  });
}

/** Build a JSON-RPC 2.0 success response. */
export function a2aRpcSuccess(id: string | number, result: unknown): unknown {
  return { jsonrpc: "2.0", id, result };
}

/** Build a JSON-RPC 2.0 error response. */
export function a2aRpcError(id: string | number | null, code: number, message: string): unknown {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Parse and validate an incoming A2A JSON-RPC request body. */
export function parseA2ARequest(body: unknown):
  | { ok: true; rpc: A2AJsonRpcRequest; params: A2ASendMessageParams }
  | { ok: false; errorCode: number; errorMessage: string } {
  const rpc = A2AJsonRpcRequestSchema.safeParse(body);
  if (!rpc.success) {
    return { ok: false, errorCode: -32700, errorMessage: "Parse error" };
  }
  if (rpc.data.method !== "message/send") {
    return { ok: false, errorCode: -32601, errorMessage: `Method not found: ${rpc.data.method}` };
  }
  const params = A2ASendMessageParamsSchema.safeParse(rpc.data.params);
  if (!params.success) {
    return { ok: false, errorCode: -32602, errorMessage: "Invalid params" };
  }
  return { ok: true, rpc: rpc.data, params: params.data };
}
