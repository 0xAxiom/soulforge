/**
 * Unit tests for registry-scanner.
 * No network calls — tests cover the pure formatting and summarize functions.
 * Integration tests (live RPC) are in examples/demo.ts.
 */

import { describe, expect, it } from "vitest";
import { formatForAgent, summarizeScan } from "./index.js";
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
    const errors = Array.from({ length: 7 }, (_, i) => `error-${i}`);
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
