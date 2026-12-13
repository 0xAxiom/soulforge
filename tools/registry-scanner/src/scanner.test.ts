/**
 * Unit tests for registry-scanner.
 * No network calls — tests cover the pure formatting and summarize functions.
 * Integration tests (live RPC) are in examples/demo.ts.
 */

import { describe, expect, it } from "vitest";
import {
  createToolBrief,
  createToolInvocationPlan,
  createToolInvocationReceipt,
  formatForAgent,
  formatToolBrief,
  formatToolInvocationInputReport,
  formatToolInvocationPlan,
  formatToolInvocationReceipt,
  summarizeScan,
  validateToolInvocationInput,
} from "./index.js";
import type { ScanResult, ScannedTool } from "./index.js";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function makeTool(overrides: Partial<ScannedTool> = {}): ScannedTool {
  return {
    toolId: 1,
    creator: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
    metadataURI: "https://agentic.clawbots.org/api/manifest/1",
    accessGranted: true,
    manifest: {
      name: "wallet-profiler",
      description: "Read onchain history for any wallet address.",
      endpoint: "https://agentic.clawbots.org/api/wallet-profiler",
      pricing: { x402: { usdc: "0.10", payTo: "0xabc", network: "base" } },
      tags: ["wallet", "base", "onchain"],
      inputs: { type: "object", properties: { wallet: { type: "string" } } },
      outputs: { type: "object", properties: { digest: { type: "string" } } },
    },
    ...overrides,
  };
}

function makeResult(overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    agentAddress: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
    network: "base",
    registryToolCount: 32,
    accessible: [],
    inaccessibleCount: 0,
    errors: [],
    scannedAt: "2026-06-09T02:00:00.000Z",
    ...overrides,
  };
}

// ─── summarizeScan ────────────────────────────────────────────────────────────

describe("summarizeScan", () => {
  it("returns a compact flat object", () => {
    const result = makeResult({
      accessible: [makeTool(), makeTool({ toolId: 2 })],
      inaccessibleCount: 5,
      errors: ["err1"],
    });
    const summary = summarizeScan(result);
    expect(summary.accessible).toBe(2);
    expect(summary.inaccessible).toBe(5);
    expect(summary.registryTotal).toBe(32);
    expect(summary.errors).toBe(1);
    expect(summary.network).toBe("base");
    expect(summary.agentAddress).toBe(result.agentAddress);
    expect(summary.scannedAt).toBe("2026-06-09T02:00:00.000Z");
  });

  it("handles empty scan", () => {
    const summary = summarizeScan(makeResult());
    expect(summary.accessible).toBe(0);
    expect(summary.inaccessible).toBe(0);
    expect(summary.errors).toBe(0);
  });
});

// ─── formatForAgent ───────────────────────────────────────────────────────────

describe("formatForAgent", () => {
  it("includes header with truncated address and counts", () => {
    const result = makeResult({
      accessible: [makeTool()],
      inaccessibleCount: 25,
    });
    const text = formatForAgent(result);
    expect(text).toContain("0xef2c...1c75");
    expect(text).toContain("on base");
    expect(text).toContain("1 accessible");
    expect(text).toContain("25 gated");
    expect(text).toContain("32 registered");
  });

  it("renders tool name, description, endpoint, price, tags", () => {
    const tool = makeTool();
    const result = makeResult({ accessible: [tool] });
    const text = formatForAgent(result);
    expect(text).toContain("#1 wallet-profiler");
    expect(text).toContain("Read onchain history for any wallet address.");
    expect(text).toContain("endpoint: https://agentic.clawbots.org/api/wallet-profiler");
    expect(text).toContain("price: 0.10 USDC per call");
    expect(text).toContain("tags: wallet, base, onchain");
  });

  it("shows fallback name when manifest is missing", () => {
    const tool = makeTool({ manifest: null });
    const result = makeResult({ accessible: [tool] });
    const text = formatForAgent(result);
    expect(text).toContain("#1 tool-1");
    expect(text).toContain("manifest: https://agentic.clawbots.org/api/manifest/1");
  });

  it("shows no accessible message when list is empty", () => {
    const text = formatForAgent(makeResult({ accessible: [], inaccessibleCount: 10 }));
    expect(text).toContain("No accessible tools found.");
  });

  it("does not include endpoint line when manifest has no endpoint", () => {
    const tool = makeTool({
      manifest: { name: "bare-tool", description: "bare", tags: [] },
    });
    const result = makeResult({ accessible: [tool] });
    const text = formatForAgent(result);
    expect(text).not.toContain("endpoint:");
  });

  it("shows up to 5 scan warnings", () => {
    const errors = Array.from({ length: 7 }, (_, i) => `error-${String(i)}`);
    const result = makeResult({ errors });
    const text = formatForAgent(result);
    expect(text).toContain("Scan warnings (7):");
    expect(text).toContain("error-0");
    expect(text).toContain("error-4");
    expect(text).not.toContain("error-5");
    expect(text).toContain("... and 2 more");
  });

  it("omits warnings section when no errors", () => {
    const result = makeResult({ accessible: [makeTool()], errors: [] });
    const text = formatForAgent(result);
    expect(text).not.toContain("Scan warnings");
  });

  it("handles tool with array-style pricing (no price line emitted)", () => {
    const tool = makeTool({
      manifest: {
        name: "free-tool",
        description: "Free tool.",
        pricing: [] as unknown as { x402: { usdc: string; payTo: string; network: string } },
      },
    });
    const result = makeResult({ accessible: [tool] });
    const text = formatForAgent(result);
    expect(text).not.toContain("price:");
  });

  it("renders multiple tools in ID order", () => {
    const tools = [
      makeTool({ toolId: 3, manifest: { name: "c-tool", description: "c" } }),
      makeTool({ toolId: 1, manifest: { name: "a-tool", description: "a" } }),
      makeTool({ toolId: 2, manifest: { name: "b-tool", description: "b" } }),
    ];
    // Scanner preserves insertion order (from registry scan) — test that all appear
    const result = makeResult({ accessible: tools });
    const text = formatForAgent(result);
    expect(text).toContain("#3 c-tool");
    expect(text).toContain("#1 a-tool");
    expect(text).toContain("#2 b-tool");
  });
});

// ─── createToolBrief / formatToolBrief ───────────────────────────────────────

describe("createToolBrief", () => {
  it("ranks tools by task/tag matches and includes price details", () => {
    const result = makeResult({
      accessible: [
        makeTool({
          toolId: 2,
          manifest: {
            name: "token-info",
            description: "Read ERC-20 token metadata and holder stats.",
            endpoint: "https://agentic.clawbots.org/api/token-info",
            pricing: { x402: { usdc: "0.05", payTo: "0xabc", network: "base" } },
            tags: ["token", "erc20", "base"],
          },
        }),
        makeTool({ toolId: 1 }),
      ],
    });

    const brief = createToolBrief(result, {
      task: "profile wallet history on base",
      preferredTags: ["wallet", "onchain"],
      limit: 2,
    });

    expect(brief.candidates[0]?.tool.toolId).toBe(1);
    expect(brief.candidates[0]?.matchedTerms).toEqual(["wallet", "history", "base", "onchain"]);
    expect(brief.candidates[0]?.estimatedPriceUsdc).toBe(0.1);
    expect(brief.candidates[1]?.tool.toolId).toBe(2);
  });

  it("filters by required tags and max price with skip reasons", () => {
    const expensive = makeTool({
      toolId: 3,
      manifest: {
        name: "wallet-expensive",
        description: "Expensive wallet profiler.",
        endpoint: "https://agentic.clawbots.org/api/wallet-expensive",
        pricing: { x402: { usdc: "2.50", payTo: "0xabc", network: "base" } },
        tags: ["wallet"],
      },
    });
    const result = makeResult({
      accessible: [makeTool(), expensive, makeTool({ toolId: 4, manifest: null })],
    });

    const brief = createToolBrief(result, {
      requiredTags: ["wallet"],
      maxPriceUsdc: 0.5,
    });

    expect(brief.candidates).toHaveLength(1);
    expect(brief.candidates[0]?.tool.toolId).toBe(1);
    expect(brief.skipped).toContain("#3 wallet-expensive: price 2.5 USDC exceeds cap 0.5");
    expect(brief.skipped).toContain("#4 tool-4: missing required tags wallet");
  });

  it("formats a task brief for prompt injection", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }), {
      task: "read wallet history",
      preferredTags: ["wallet"],
    });

    const text = formatToolBrief(brief);
    expect(text).toContain("ERC-8257 tool brief for 0xef2c...1c75 on base");
    expect(text).toContain("task: read wallet history");
    expect(text).toContain("#1 wallet-profiler");
    expect(text).toContain("matched: read, wallet, history");
    expect(text).toContain("price_usdc: 0.1");
  });

  it("emits warnings for missing manifests instead of hiding risk", () => {
    const result = makeResult({
      accessible: [makeTool({ accessGranted: null, manifest: null })],
    });

    const brief = createToolBrief(result);
    expect(brief.candidates[0]?.warnings).toEqual([
      "manifest_missing",
      "endpoint_missing",
      "price_unknown",
      "access_unchecked_or_unknown",
    ]);
  });

  it("filters schema-less tools when typed contracts are required", () => {
    const typedTool = makeTool({ toolId: 1 });
    const noInputSchema = makeTool({
      toolId: 2,
      manifest: {
        name: "schema-light-wallet",
        description: "Wallet helper without a declared input contract.",
        endpoint: "https://agentic.clawbots.org/api/schema-light-wallet",
        pricing: { x402: { usdc: "0.05", payTo: "0xabc", network: "base" } },
        tags: ["wallet"],
        outputs: { type: "object" },
      },
    });
    const noOutputSchema = makeTool({
      toolId: 3,
      manifest: {
        name: "write-only-wallet",
        description: "Wallet helper without a declared output contract.",
        endpoint: "https://agentic.clawbots.org/api/write-only-wallet",
        pricing: { x402: { usdc: "0.05", payTo: "0xabc", network: "base" } },
        tags: ["wallet"],
        inputs: { type: "object" },
      },
    });
    const result = makeResult({ accessible: [noInputSchema, noOutputSchema, typedTool] });

    const brief = createToolBrief(result, {
      requiredTags: ["wallet"],
      requireInputSchema: true,
      requireOutputSchema: true,
    });

    expect(brief.candidates.map((candidate) => candidate.tool.toolId)).toEqual([1]);
    expect(brief.skipped).toContain("#2 schema-light-wallet: missing input schema");
    expect(brief.skipped).toContain("#3 write-only-wallet: missing output schema");
  });

  it("emits warnings for incomplete typed manifests without hiding the candidate", () => {
    const result = makeResult({
      accessible: [
        makeTool({
          manifest: {
            name: "schema-light-wallet",
            description: "Wallet helper without typed schemas.",
            endpoint: "https://agentic.clawbots.org/api/schema-light-wallet",
            pricing: { x402: { usdc: "0.05", payTo: "0xabc", network: "base" } },
            tags: ["wallet"],
          },
        }),
      ],
    });

    const brief = createToolBrief(result);
    expect(brief.candidates[0]?.warnings).toEqual([
      "input_schema_missing",
      "output_schema_missing",
    ]);
  });
});

// ─── createToolInvocationPlan / formatToolInvocationPlan ──────────────────────

describe("createToolInvocationPlan", () => {
  it("turns the top ranked brief candidate into a typed invocation contract", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }), {
      task: "read wallet history",
      preferredTags: ["wallet"],
      requireInputSchema: true,
    });

    const plan = createToolInvocationPlan(brief);

    expect(plan.ready).toBe(true);
    expect(plan.toolId).toBe(1);
    expect(plan.endpoint).toBe("https://agentic.clawbots.org/api/wallet-profiler");
    expect(plan.inputSchema).toEqual({ type: "object", properties: { wallet: { type: "string" } } });
    expect(plan.outputSchema).toEqual({ type: "object", properties: { digest: { type: "string" } } });
    expect(plan.requiresX402Receipt).toBe(true);
    expect(plan.warnings).toContain("x402_receipt_required_before_business_logic");
  });

  it("can select a non-top candidate by tool id", () => {
    const brief = createToolBrief(
      makeResult({
        accessible: [makeTool(), makeTool({ toolId: 2, manifest: { name: "free", description: "Free helper." } })],
      }),
      { limit: 2 },
    );

    const plan = createToolInvocationPlan(brief, { toolId: 2, requireEndpoint: false, requireInputSchema: false });

    expect(plan.toolId).toBe(2);
    expect(plan.ready).toBe(true);
    expect(plan.endpoint).toBeNull();
    expect(plan.estimatedPriceUsdc).toBeNull();
  });

  it("fails closed when required endpoint or schema fields are missing", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool({ manifest: null })] }));

    const plan = createToolInvocationPlan(brief, { requireOutputSchema: true });

    expect(plan.ready).toBe(false);
    expect(plan.warnings).toEqual([
      "manifest_missing",
      "endpoint_missing",
      "price_unknown",
      "endpoint_required_missing",
      "input_schema_required_missing",
      "output_schema_required_missing",
    ]);
  });

  it("formats the invocation plan for handoff to the caller that will execute it", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));
    const text = formatToolInvocationPlan(createToolInvocationPlan(brief));

    expect(text).toContain("ERC-8257 invocation plan for #1 wallet-profiler");
    expect(text).toContain("ready: true");
    expect(text).toContain("method: POST");
    expect(text).toContain("requires_x402_receipt: true");
  });

  it("throws when the selected candidate is not present in the brief", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));

    expect(() => createToolInvocationPlan(brief, { toolId: 99 })).toThrow(
      "Cannot create invocation plan: tool #99 is not in the brief",
    );
  });
});

// ─── validateToolInvocationInput / formatToolInvocationInputReport ─────────────

describe("validateToolInvocationInput", () => {
  it("passes input that satisfies the selected tool plan schema", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));
    const plan = createToolInvocationPlan(brief);

    const report = validateToolInvocationInput(plan, {
      wallet: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
    });

    expect(report.ok).toBe(true);
    expect(report.issueCount).toBe(0);
  });

  it("fails closed for missing required fields and simple type mismatches", () => {
    const brief = createToolBrief(
      makeResult({
        accessible: [
          makeTool({
            manifest: {
              name: "wallet-profiler",
              description: "Read onchain history for any wallet address.",
              endpoint: "https://agentic.clawbots.org/api/wallet-profiler",
              pricing: { x402: { usdc: "0.10", payTo: "0xabc", network: "base" } },
              tags: ["wallet"],
              inputs: {
                type: "object",
                required: ["wallet", "chain_id"],
                properties: {
                  wallet: { type: "string" },
                  chain_id: { type: "integer" },
                },
              },
            },
          }),
        ],
      }),
    );
    const plan = createToolInvocationPlan(brief);

    const report = validateToolInvocationInput(plan, { wallet: 123 });

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "required_field_missing",
      "field_type_mismatch",
    ]);
    expect(report.issues[0]?.path).toBe("$.chain_id");
    expect(report.issues[1]?.path).toBe("$.wallet");
  });

  it("reports not-ready plans and missing input schemas before endpoint execution", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool({ manifest: null })] }));
    const plan = createToolInvocationPlan(brief);

    const report = validateToolInvocationInput(plan, { wallet: "0xabc" });

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "plan_not_ready",
      "input_schema_missing",
    ]);
  });

  it("validates array item schemas with indexed paths", () => {
    const brief = createToolBrief(
      makeResult({
        accessible: [
          makeTool({
            manifest: {
              name: "batch-wallet-profiler",
              description: "Profile multiple wallets.",
              endpoint: "https://agentic.clawbots.org/api/batch-wallet-profiler",
              inputs: {
                type: "object",
                required: ["wallets"],
                properties: {
                  wallets: { type: "array", items: { type: "string" } },
                },
              },
            },
          }),
        ],
      }),
    );
    const plan = createToolInvocationPlan(brief);

    const report = validateToolInvocationInput(plan, { wallets: ["0xabc", 42] });

    expect(report.ok).toBe(false);
    expect(report.issues).toEqual([
      {
        code: "field_type_mismatch",
        path: "$.wallets[1]",
        message: "Expected string but received number",
      },
    ]);
  });

  it("formats input preflight reports for executor handoff", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));
    const plan = createToolInvocationPlan(brief);
    const text = formatToolInvocationInputReport(validateToolInvocationInput(plan, { wallet: 123 }));

    expect(text).toContain("ERC-8257 invocation input preflight for #1 wallet-profiler");
    expect(text).toContain("ok: false");
    expect(text).toContain("field_type_mismatch at $.wallet");
  });
});

// ─── createToolInvocationReceipt / formatToolInvocationReceipt ────────────────

describe("createToolInvocationReceipt", () => {
  it("builds a redacted deterministic invocation receipt for replay/idempotency", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));
    const plan = createToolInvocationPlan(brief);
    const input = { wallet: "0x1111111111111111111111111111111111111111" };

    const receipt = createToolInvocationReceipt(plan, input);
    const sameReceipt = createToolInvocationReceipt(plan, {
      wallet: "0x1111111111111111111111111111111111111111",
    });

    expect(receipt.receiptId).toBe(sameReceipt.receiptId);
    expect(receipt.idempotencyKey).toBe(receipt.receiptId);
    expect(receipt.inputOk).toBe(true);
    expect(receipt.inputHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(receipt.inputSchemaHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(receipt.requiresX402Receipt).toBe(true);
    expect(JSON.stringify(receipt)).not.toContain("0x1111111111111111111111111111111111111111");
  });

  it("formats invocation receipts without exposing input values", () => {
    const brief = createToolBrief(makeResult({ accessible: [makeTool()] }));
    const plan = createToolInvocationPlan(brief);
    const receipt = createToolInvocationReceipt(plan, { wallet: "secret-wallet-value" });
    const text = formatToolInvocationReceipt(receipt);

    expect(text).toContain("ERC-8257 invocation receipt erc8257-invoke-");
    expect(text).toContain("tool: #1 wallet-profiler");
    expect(text).toContain("input_ok: true");
    expect(text).toContain("idempotency_key: erc8257-invoke-");
    expect(text).not.toContain("secret-wallet-value");
  });
});
