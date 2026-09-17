import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildEndpointTool, planEndpointToolCall } from "./index.js";

const inputSchema = z.object({ message: z.string().min(1), priority: z.number().optional() });
const outputSchema = z.object({ ok: z.boolean() });

const def = {
  name: "mock-endpoint",
  description: "Calls a mock endpoint",
  url: "https://example.test/api/run",
  inputSchema,
  outputSchema,
  headers: { Authorization: "Bearer secret", "x-agent": "soulforge" },
};

describe("endpoint-tool plans", () => {
  it("builds a redacted side-effect-free POST plan", () => {
    const plan = planEndpointToolCall(def, { priority: 2, message: "ship" });

    expect(plan.ok).toBe(true);
    expect(plan.method).toBe("POST");
    expect(plan.url).toBe("https://example.test/api/run");
    expect(plan.header_names).toEqual(["Accept", "Authorization", "Content-Type", "x-agent"]);
    expect(plan.body_sha256).toBe(plan.input_sha256);
    expect(JSON.stringify(plan)).not.toContain("secret");
    expect(JSON.stringify(plan)).not.toContain("ship");
  });

  it("plans GET query expansion without a body hash", () => {
    const plan = planEndpointToolCall(
      { ...def, method: "GET" },
      { message: "hello world", priority: 1 }
    );

    expect(plan.ok).toBe(true);
    expect(plan.method).toBe("GET");
    expect(plan.body_sha256).toBeNull();
    expect(plan.url).toContain("message=hello+world");
    expect(plan.url).toContain("priority=1");
  });

  it("surfaces invalid input and unsafe endpoint URLs before fetch", () => {
    const plan = planEndpointToolCall(
      { ...def, url: "file:///tmp/socket" },
      { message: "" }
    );

    expect(plan.ok).toBe(false);
    expect(plan.issues.map((issue) => issue.code)).toEqual(["unsafe_url", "validation_input"]);
  });

  it("exposes plan() on built tools and call() still executes valid requests", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const tool = buildEndpointTool({ ...def, fetchImpl });
    expect(tool.plan({ message: "go" }).ok).toBe(true);

    const result = await tool.call({ message: "go" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.output.ok).toBe(true);
  });
});
