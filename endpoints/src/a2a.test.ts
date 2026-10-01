import { describe, it, expect } from "vitest";
import {
  A2AAgentCardSchema,
  A2APartSchema,
  A2ATaskSchema,
  agentCardFromManifest,
  createA2ATask,
  createFailedA2ATask,
  parseA2ARequest,
  a2aRpcSuccess,
  a2aRpcError,
} from "./a2a.js";
import type { EndpointManifestContract } from "./contracts.js";

// Minimal valid manifest to test the builder with
const testManifest: EndpointManifestContract = {
  name: "url-inspector",
  version: "0.2.0",
  description: "Inspects URLs and returns metadata.",
  routes: [
    {
      path: "/api/inspect",
      method: "POST",
      auth: "api-key",
      description: "Inspect a URL and return title, description, and status.",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      side_effects: [],
      emits_observability: ["latency", "error"],
      replay: { deterministic: true, receipt_required: false, notes: "Idempotent for same URL." },
    },
  ],
  publisher: { name: "soulforge-test", url: "https://example.com" },
};

const x402Manifest: EndpointManifestContract = {
  name: "wallet-profiler",
  version: "0.1.0",
  description: "Returns an agent-digestible wallet profile.",
  routes: [
    {
      path: "/api/profile",
      method: "POST",
      auth: "x402",
      description: "Profile a wallet address.",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      side_effects: [],
      emits_observability: ["latency", "error", "receipt"],
      replay: { deterministic: false, receipt_required: true, notes: "Live chain query." },
      payment: { price_usd: "0.01", network: "base", pay_to_env: "PAY_TO_ADDRESS" },
    },
  ],
  publisher: { name: "soulforge-test" },
};

// ── Part validation ────────────────────────────────────────────────────────

describe("A2APartSchema", () => {
  it("accepts a valid text part", () => {
    const part = A2APartSchema.parse({ kind: "text", text: "hello" });
    expect(part.kind).toBe("text");
  });

  it("accepts a valid data part", () => {
    const part = A2APartSchema.parse({ kind: "data", data: { count: 3 } });
    expect(part.kind).toBe("data");
  });

  it("rejects a text part without text field", () => {
    expect(() => A2APartSchema.parse({ kind: "text" })).toThrow();
  });

  it("rejects a data part without data field", () => {
    expect(() => A2APartSchema.parse({ kind: "data" })).toThrow();
  });
});

// ── AgentCard builder ──────────────────────────────────────────────────────

describe("agentCardFromManifest", () => {
  it("builds a valid agent card from a minimal manifest", () => {
    const card = agentCardFromManifest(testManifest, {
      baseUrl: "https://url-inspector.vercel.app",
    });
    const parsed = A2AAgentCardSchema.safeParse(card);
    expect(parsed.success).toBe(true);
    expect(card.id).toBe("url-inspector");
    expect(card.name).toBe("url-inspector");
    expect(card.skills).toHaveLength(1);
    expect(card.skills[0]?.id).toBe("api-inspect");
  });

  it("reflects api-key auth as a security scheme", () => {
    const card = agentCardFromManifest(testManifest, {
      baseUrl: "https://url-inspector.vercel.app",
    });
    expect(card.securitySchemes?.["apiKey"]).toBeDefined();
    expect(card.security).toEqual([{ apiKey: [] }]);
  });

  it("reflects x402 auth as a security scheme", () => {
    const card = agentCardFromManifest(x402Manifest, {
      baseUrl: "https://wallet-profiler.vercel.app",
    });
    expect(card.securitySchemes?.["x402"]).toBeDefined();
    expect(card.security).toEqual([{ x402: [] }]);
  });

  it("tags x402 routes with x402-gated", () => {
    const card = agentCardFromManifest(x402Manifest, {
      baseUrl: "https://wallet-profiler.vercel.app",
    });
    expect(card.skills[0]?.tags).toContain("x402-gated");
  });

  it("respects the agentId override", () => {
    const card = agentCardFromManifest(testManifest, {
      baseUrl: "https://url-inspector.vercel.app",
      agentId: "custom-agent-id",
    });
    expect(card.id).toBe("custom-agent-id");
  });

  it("reflects streaming flag", () => {
    const card = agentCardFromManifest(testManifest, {
      baseUrl: "https://url-inspector.vercel.app",
      streaming: true,
    });
    expect(card.capabilities.streaming).toBe(true);
  });

  it("propagates publisher from manifest", () => {
    const card = agentCardFromManifest(testManifest, {
      baseUrl: "https://url-inspector.vercel.app",
    });
    expect(card.publisher?.name).toBe("soulforge-test");
    expect(card.publisher?.url).toBe("https://example.com");
  });
});

// ── Task helpers ───────────────────────────────────────────────────────────

describe("createA2ATask", () => {
  it("creates a completed task with data artifact", () => {
    const task = createA2ATask("t1", "ctx1", { score: 0.95 });
    const parsed = A2ATaskSchema.safeParse(task);
    expect(parsed.success).toBe(true);
    expect(task.status.state).toBe("completed");
    expect(task.artifacts).toHaveLength(1);
    const artifact = task.artifacts[0];
    expect(artifact?.parts[0]?.kind).toBe("data");
    expect((artifact?.parts[0] as { kind: "data"; data: unknown })?.data).toEqual({ score: 0.95 });
  });

  it("uses replay-stable artifact ids independent of object key order", () => {
    const left = createA2ATask("t-stable", "ctx-stable", { z: 2, a: { b: true, a: false } });
    const right = createA2ATask("t-stable", "ctx-stable", { a: { a: false, b: true }, z: 2 });

    expect(left.artifacts[0]?.artifactId).toBe(right.artifacts[0]?.artifactId);
    expect(left.artifacts[0]?.artifactId).toMatch(/^artifact-[a-f0-9]{16}$/);
  });

  it("allows explicit artifact handoff metadata", () => {
    const task = createA2ATask(
      "t-meta",
      "ctx-meta",
      { profile: "active" },
      { artifactId: "profile-artifact", artifactName: "wallet_profile", metadata: { schema: "wallet-profile.v1" } }
    );

    expect(task.artifacts[0]).toMatchObject({
      artifactId: "profile-artifact",
      name: "wallet_profile",
      metadata: { schema: "wallet-profile.v1" },
    });
  });
});

describe("createFailedA2ATask", () => {
  it("creates a failed task with error message", () => {
    const task = createFailedA2ATask("t2", "ctx2", "upstream timeout");
    expect(task.status.state).toBe("failed");
    expect(task.artifacts).toHaveLength(0);
    expect(task.status.message?.parts[0]?.kind).toBe("text");
  });

  it("uses replay-stable failure message ids", () => {
    const left = createFailedA2ATask("t-fail", "ctx-fail", "upstream timeout");
    const right = createFailedA2ATask("t-fail", "ctx-fail", "upstream timeout");

    expect(left.status.message?.messageId).toBe(right.status.message?.messageId);
    expect(left.status.message?.messageId).toMatch(/^message-[a-f0-9]{16}$/);
  });
});

// ── JSON-RPC helpers ───────────────────────────────────────────────────────

describe("parseA2ARequest", () => {
  it("returns ok for a valid message/send request", () => {
    const body = {
      jsonrpc: "2.0",
      id: "req-1",
      method: "message/send",
      params: {
        message: {
          messageId: "msg-1",
          role: "user",
          parts: [{ kind: "text", text: "inspect https://example.com" }],
        },
      },
    };
    const result = parseA2ARequest(body);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.params.message.parts[0]?.kind).toBe("text");
    }
  });

  it("rejects malformed JSON-RPC body", () => {
    const result = parseA2ARequest({ not: "valid" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errorCode).toBe(-32700);
  });

  it("rejects unknown method", () => {
    const result = parseA2ARequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tasks/list",
      params: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errorCode).toBe(-32601);
  });
});

describe("a2aRpcSuccess / a2aRpcError", () => {
  it("wraps result in JSON-RPC envelope", () => {
    const resp = a2aRpcSuccess("req-1", { foo: "bar" });
    expect(resp).toEqual({ jsonrpc: "2.0", id: "req-1", result: { foo: "bar" } });
  });

  it("builds error envelope", () => {
    const resp = a2aRpcError(null, -32700, "Parse error");
    expect(resp).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  });
});
