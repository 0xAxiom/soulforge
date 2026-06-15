import { describe, it, expect } from "vitest";
import {
  validateManifest,
  buildManifest,
  buildRegisterToolCalldata,
  computeManifestHash,
  planRegistration,
  REGISTRY_ADDRESS,
  ZERO_ADDRESS,
  type ToolManifest,
  type ToolDescriptor,
} from "./index.js";

// ─── validateManifest ────────────────────────────────────────────────────────

describe("validateManifest", () => {
  it("accepts a minimal valid manifest", () => {
    const result = validateManifest({ name: "price-tool", description: "Fetches token price." });
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("rejects a manifest missing name", () => {
    const result = validateManifest({ description: "Missing name." });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((e) => e.includes("name"))).toBe(true);
  });

  it("rejects a manifest missing description", () => {
    const result = validateManifest({ name: "price-tool" });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("description"))).toBe(true);
  });

  it("rejects empty name", () => {
    const result = validateManifest({ name: "", description: "Non-empty desc." });
    expect(result.valid).toBe(false);
  });

  it("accepts a manifest with all optional fields", () => {
    const manifest: ToolManifest = {
      name: "wallet-profiler",
      description: "Reads onchain history.",
      endpoint: "https://agentic.clawbots.org/wallet-profiler",
      category: "wallet",
      tags: ["wallet", "onchain"],
      inputs: { wallet: { type: "string" } },
      outputs: { summary: { type: "string" } },
    };
    const result = validateManifest(manifest);
    expect(result.valid).toBe(true);
  });

  it("accepts a manifest with x402 pricing", () => {
    const manifest: ToolManifest = {
      name: "paid-tool",
      description: "A paid tool.",
      endpoint: "https://example.com/tool",
      pricing: {
        x402: {
          usdc: "0.01",
          payTo: "0x1234567890123456789012345678901234567890",
          network: "base",
        },
      },
    };
    const result = validateManifest(manifest);
    expect(result.valid).toBe(true);
  });

  it("rejects non-object input", () => {
    expect(validateManifest(null).valid).toBe(false);
    expect(validateManifest("string").valid).toBe(false);
    expect(validateManifest(42).valid).toBe(false);
  });
});

// ─── buildManifest ───────────────────────────────────────────────────────────

describe("buildManifest", () => {
  const minimalDescriptor: ToolDescriptor = {
    slug: "price-tool",
    name: "Price Tool",
    description: "Fetches current token price.",
    endpoint: "https://agentic.clawbots.org/price",
  };

  it("builds a manifest from a minimal descriptor", () => {
    const manifest = buildManifest(minimalDescriptor);
    expect(manifest.name).toBe("Price Tool");
    expect(manifest.description).toBe("Fetches current token price.");
    expect(manifest.endpoint).toBe("https://agentic.clawbots.org/price");
    expect(manifest.pricing).toBeUndefined();
  });

  it("includes x402 pricing when priceUsdc and payTo are provided", () => {
    const manifest = buildManifest({
      ...minimalDescriptor,
      priceUsdc: "0.05",
      payTo: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
      network: "base",
    });
    expect(manifest.pricing).toBeDefined();
    expect(manifest.pricing?.x402?.usdc).toBe("0.05");
    expect(manifest.pricing?.x402?.payTo).toBe("0xef2cc7d15d3421629f93ffa39727f14179f31c75");
    expect(manifest.pricing?.x402?.network).toBe("base");
  });

  it("omits pricing when only priceUsdc is set (no payTo)", () => {
    const manifest = buildManifest({ ...minimalDescriptor, priceUsdc: "0.01" });
    expect(manifest.pricing).toBeUndefined();
  });

  it("includes category and tags when provided", () => {
    const manifest = buildManifest({
      ...minimalDescriptor,
      category: "token",
      tags: ["price", "defi"],
    });
    expect(manifest.category).toBe("token");
    expect(manifest.tags).toEqual(["price", "defi"]);
  });

  it("passes validation after building", () => {
    const manifest = buildManifest(minimalDescriptor);
    const result = validateManifest(manifest);
    expect(result.valid).toBe(true);
  });
});

// ─── buildRegisterToolCalldata ───────────────────────────────────────────────

describe("buildRegisterToolCalldata", () => {
  const sampleHash = "0x" + "ab".repeat(32);

  it("returns calldata targeting REGISTRY_ADDRESS", () => {
    const result = buildRegisterToolCalldata({
      metadataURI: "https://agentic.clawbots.org/price/manifest",
      manifestHash: sampleHash,
    });
    expect(result.to).toBe(REGISTRY_ADDRESS);
  });

  it("produces a 0x-prefixed hex data string", () => {
    const result = buildRegisterToolCalldata({
      metadataURI: "https://example.com/manifest",
      manifestHash: sampleHash,
    });
    expect(result.data).toMatch(/^0x[0-9a-f]+$/i);
  });

  it("returns a human-readable description mentioning the metadataURI", () => {
    const uri = "https://example.com/my-tool/manifest";
    const result = buildRegisterToolCalldata({ metadataURI: uri, manifestHash: sampleHash });
    expect(result.description).toContain(uri);
  });

  it("defaults accessPredicate to ZERO_ADDRESS when omitted", () => {
    const a = buildRegisterToolCalldata({
      metadataURI: "https://example.com/manifest",
      manifestHash: sampleHash,
    });
    const b = buildRegisterToolCalldata({
      metadataURI: "https://example.com/manifest",
      manifestHash: sampleHash,
      accessPredicate: ZERO_ADDRESS,
    });
    expect(a.data).toBe(b.data);
  });

  it("produces different calldata for different URIs", () => {
    const a = buildRegisterToolCalldata({ metadataURI: "https://a.example.com/m", manifestHash: sampleHash });
    const b = buildRegisterToolCalldata({ metadataURI: "https://b.example.com/m", manifestHash: sampleHash });
    expect(a.data).not.toBe(b.data);
  });
});

// ─── computeManifestHash ─────────────────────────────────────────────────────

describe("computeManifestHash", () => {
  const manifest: ToolManifest = { name: "price-tool", description: "Token price." };

  it("returns a 0x-prefixed 32-byte hex string", async () => {
    const hash = await computeManifestHash(manifest);
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("is deterministic for the same manifest", async () => {
    const h1 = await computeManifestHash(manifest);
    const h2 = await computeManifestHash(manifest);
    expect(h1).toBe(h2);
  });

  it("produces different hashes for different manifests", async () => {
    const h1 = await computeManifestHash({ name: "tool-a", description: "A." });
    const h2 = await computeManifestHash({ name: "tool-b", description: "B." });
    expect(h1).not.toBe(h2);
  });

  it("hash changes when description changes", async () => {
    const h1 = await computeManifestHash({ name: "tool", description: "v1" });
    const h2 = await computeManifestHash({ name: "tool", description: "v2" });
    expect(h1).not.toBe(h2);
  });
});

// ─── planRegistration ────────────────────────────────────────────────────────

describe("planRegistration", () => {
  const descriptor: ToolDescriptor = {
    slug: "price-tool",
    name: "Price Tool",
    description: "Fetches token price from Bankr API.",
    endpoint: "https://agentic.clawbots.org/price",
    category: "token",
    tags: ["price", "token"],
  };

  it("returns a valid plan with manifest, hash, calldata", async () => {
    const plan = await planRegistration(descriptor);
    expect(plan.manifest.name).toBe("Price Tool");
    expect(plan.manifestHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(plan.validation.valid).toBe(true);
    expect(plan.calldata.to).toBe(REGISTRY_ADDRESS);
  });

  it("defaults metadataURI to <endpoint>/manifest", async () => {
    const plan = await planRegistration(descriptor);
    expect(plan.metadataURI).toBe("https://agentic.clawbots.org/price/manifest");
  });

  it("accepts a custom metadataURI override", async () => {
    const customURI = "https://cdn.example.com/manifests/price-tool.json";
    const plan = await planRegistration(descriptor, { metadataURI: customURI });
    expect(plan.metadataURI).toBe(customURI);
  });

  it("defaults accessPredicate to ZERO_ADDRESS", async () => {
    const plan = await planRegistration(descriptor);
    expect(plan.accessPredicate).toBe(ZERO_ADDRESS);
  });

  it("accepts a custom accessPredicate", async () => {
    const predicate = "0x1234567890123456789012345678901234567890";
    const plan = await planRegistration(descriptor, { accessPredicate: predicate });
    expect(plan.accessPredicate).toBe(predicate);
  });

  it("calldata description mentions the metadataURI", async () => {
    const plan = await planRegistration(descriptor);
    expect(plan.calldata.description).toContain(plan.metadataURI);
  });

  it("includes an estimatedGasNote", async () => {
    const plan = await planRegistration(descriptor);
    expect(typeof plan.estimatedGasNote).toBe("string");
    expect(plan.estimatedGasNote.length).toBeGreaterThan(0);
  });
});
