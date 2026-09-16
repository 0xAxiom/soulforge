import { describe, expect, it } from "vitest";
import { buildToolTaxonomy, classifyTool, formatToolTaxonomy } from "./index.js";

const schema = { type: "object", properties: {}, additionalProperties: false };

describe("tool-taxonomy", () => {
  it("classifies tool descriptors into stable domains and side-effect classes", () => {
    const report = buildToolTaxonomy([
      {
        name: "bankr-swap",
        description: "Swap tokens with x402 payment receipts",
        tags: ["defi", "base"],
        networks: ["base"],
        inputSchema: schema,
        outputSchema: schema,
      },
      {
        name: "knowledge-search",
        description: "Search curated documents and return grounded chunks",
        tags: ["retrieval"],
        inputSchema: schema,
        outputSchema: schema,
      },
      {
        name: "tweet-reply",
        description: "Publish a Twitter reply to a relevant mention",
        tags: ["social"],
        inputSchema: schema,
        outputSchema: schema,
      },
    ], { requireSchemas: true });

    expect(report.ready_for_context).toBe(true);
    expect(report.buckets.map((bucket) => bucket.domain)).toEqual(["finance", "social", "data"]);
    expect(report.classified.map((entry) => entry.context_label)).toEqual([
      "finance:economic:bankr-swap",
      "data:read:knowledge-search",
      "social:publish:tweet-reply",
    ]);
  });

  it("fails economic tools that omit network scope", () => {
    const report = buildToolTaxonomy([
      {
        name: "token-transfer",
        description: "Send USDC to a wallet",
        inputSchema: schema,
        outputSchema: schema,
      },
    ], { requireSchemas: true });

    expect(report.ready_for_context).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_network_scope");
  });

  it("honors caller-declared side effects over keyword inference", () => {
    const classified = classifyTool({
      name: "registry-scan",
      description: "Scan registry metadata for available endpoints",
      sideEffects: ["read"],
    });

    expect(classified.domain).toBe("infrastructure");
    expect(classified.side_effect_class).toBe("read");
  });

  it("formats a compact context report", () => {
    const report = buildToolTaxonomy([
      { name: "recall", description: "Read memory session state", tags: ["memory"] },
    ]);

    expect(formatToolTaxonomy(report, "demo")).toContain("demo: 1 tools");
    expect(formatToolTaxonomy(report)).toContain("memory");
  });
});
