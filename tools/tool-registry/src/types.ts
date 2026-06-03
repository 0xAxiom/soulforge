import { z } from "zod";

// ─── ERC-8257 ToolRegistry contract types ─────────────────────────────────────

export const NetworkSchema = z.enum(["base", "ethereum"]);
export type Network = z.infer<typeof NetworkSchema>;

export const REGISTRY_ADDRESS = "0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1";

export const RPC_ENDPOINTS: Record<Network, string> = {
  base: "https://mainnet.base.org",
  ethereum: "https://eth.llamarpc.com",
};

export interface ToolConfig {
  toolId: number;
  creator: string;
  metadataURI: string;
  manifestHash: string;
  accessPredicate: string;
}

export interface ToolManifest {
  name: string;
  description: string;
  endpoint?: string;
  pricing?: {
    x402?: {
      usdc: string;
      payTo: string;
      network: string;
    };
  };
  category?: string;
  tags?: string[];
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}

export interface AccessCheckResult {
  supported: boolean;
  granted: boolean;
}

export interface RegisterToolParams {
  metadataURI: string;
  manifestHash: string;
  accessPredicate?: string;
}

export interface RegistryState {
  name: string;
  version: string;
  chain: Network;
  toolCount: number;
}

export const ToolManifestSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  endpoint: z.string().url().optional(),
  pricing: z.union([
    z.object({
      x402: z.object({
        usdc: z.string(),
        payTo: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
        network: z.string(),
      }).optional(),
    }),
    z.array(z.record(z.string(), z.unknown())),
  ]).optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
  outputs: z.record(z.string(), z.unknown()).optional(),
});

// Function selectors (keccak256 of signature, first 4 bytes)
export const SELECTORS = {
  name: "0x06fdde03",
  version: "0x54fd4d50",
  toolCount: "0xfaf23b23",
  getToolConfig: "0xa0178453",
  hasAccess: "0xa7e3775b",
  tryHasAccess: "0x2361abf3",
  registerTool: "0x3d53dd9f",
} as const;

export const ZERO_ADDRESS = "0x" + "0".repeat(40);
