import { describe, it, expect } from "vitest";
import { WalletProfilerInputSchema, SUPPORTED_NETWORKS } from "./index.js";

describe("WalletProfilerInputSchema", () => {
  it("accepts a valid base address", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      network: "base"
    });
    expect(result.success).toBe(true);
  });

  it("rejects non-hex address", () => {
    const result = WalletProfilerInputSchema.safeParse({ address: "not-an-address" });
    expect(result.success).toBe(false);
  });

  it("rejects address with wrong length", () => {
    const result = WalletProfilerInputSchema.safeParse({ address: "0x1234" });
    expect(result.success).toBe(false);
  });

  it("defaults network to base", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.network).toBe("base");
  });

  it("accepts all supported networks", () => {
    for (const network of SUPPORTED_NETWORKS) {
      const result = WalletProfilerInputSchema.safeParse({
        address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
        network
      });
      expect(result.success, `Expected ${network} to be valid`).toBe(true);
    }
  });

  it("rejects unsupported network", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      network: "polygon"
    });
    expect(result.success).toBe(false);
  });

  it("defaults includeTokenBalances to false", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.includeTokenBalances).toBe(false);
  });

  it("rejects recentTxLimit above max", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      recentTxLimit: 100
    });
    expect(result.success).toBe(false);
  });
});
