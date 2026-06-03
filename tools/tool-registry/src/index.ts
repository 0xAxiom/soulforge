/**
 * ERC-8257 Tool Registry — read, register, and verify agent tools on-chain.
 *
 * Zero external deps beyond zod. Uses raw JSON-RPC (no viem/ethers).
 * Supports Base mainnet and Ethereum mainnet.
 *
 * Read operations (scan, lookup, access check) work out of the box.
 * Write operations (register) return unsigned tx data for external signing.
 */

import {
  type Network,
  type ToolConfig,
  type ToolManifest,
  type AccessCheckResult,
  type RegisterToolParams,
  type RegistryState,
  ToolManifestSchema,
  REGISTRY_ADDRESS,
  RPC_ENDPOINTS,
  SELECTORS,
  ZERO_ADDRESS,
} from "./types.js";

export {
  type Network,
  type ToolConfig,
  type ToolManifest,
  type AccessCheckResult,
  type RegisterToolParams,
  type RegistryState,
  ToolManifestSchema,
  REGISTRY_ADDRESS,
  ZERO_ADDRESS,
} from "./types.js";

// ─── ABI encoding helpers (zero-dep) ─────────────────────────────────────────

function pad32(hex: string): string {
  return hex.replace(/^0x/, "").padStart(64, "0");
}

function encodeUint256(n: number | bigint): string {
  return pad32(BigInt(n).toString(16));
}

function encodeAddress(addr: string): string {
  return pad32(addr.replace(/^0x/, ""));
}

function encodeBytes(hex: string): string {
  const data = hex.replace(/^0x/, "");
  const len = data.length / 2;
  const padded = data.padEnd(Math.ceil(data.length / 64) * 64, "0");
  return encodeUint256(len) + padded;
}

function decodeUint256(hex: string, offset = 0): bigint {
  return BigInt("0x" + hex.slice(offset, offset + 64));
}

function decodeAddress(hex: string, offset = 0): string {
  return "0x" + hex.slice(offset + 24, offset + 64);
}

function decodeBytes32(hex: string, offset = 0): string {
  return "0x" + hex.slice(offset, offset + 64);
}

function decodeString(hex: string, baseOffset: number, ptrOffset: number): string {
  const ptr = Number(decodeUint256(hex, ptrOffset)) * 2;
  const absOffset = baseOffset + ptr;
  const len = Number(decodeUint256(hex, absOffset));
  const start = absOffset + 64;
  return Buffer.from(hex.slice(start, start + len * 2), "hex").toString("utf8");
}

// ─── RPC ──────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpcCall(rpc: string, to: string, data: string, retries = 3): Promise<string> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "eth_call",
    params: [{ to, data }, "latest"],
  });
  for (let attempt = 0; attempt < retries; attempt++) {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const json = await res.json();
    if ((json as any).error?.message?.includes("rate limit") && attempt < retries - 1) {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if ((json as any).error) throw new Error(`RPC error: ${(json as any).error.message}`);
    return (json as any).result;
  }
  throw new Error("RPC retries exhausted");
}

function getRpc(network: Network): string {
  return RPC_ENDPOINTS[network];
}

// ─── Read operations ──────────────────────────────────────────────────────────

export async function getRegistryState(network: Network = "base"): Promise<RegistryState> {
  const rpc = getRpc(network);

  const [nameRaw, versionRaw, countRaw] = await Promise.all([
    rpcCall(rpc, REGISTRY_ADDRESS, SELECTORS.name),
    rpcCall(rpc, REGISTRY_ADDRESS, SELECTORS.version),
    rpcCall(rpc, REGISTRY_ADDRESS, SELECTORS.toolCount),
  ]);

  const nameHex = nameRaw.slice(2);
  const nameLen = Number(decodeUint256(nameHex, 64));
  const name = Buffer.from(nameHex.slice(128, 128 + nameLen * 2), "hex").toString("utf8");

  const versionHex = versionRaw.slice(2);
  const versionLen = Number(decodeUint256(versionHex, 64));
  const version = Buffer.from(versionHex.slice(128, 128 + versionLen * 2), "hex").toString("utf8");

  return {
    name,
    version,
    chain: network,
    toolCount: Number(BigInt(countRaw)),
  };
}

export async function getToolConfig(toolId: number, network: Network = "base"): Promise<ToolConfig> {
  const rpc = getRpc(network);
  const data = SELECTORS.getToolConfig + encodeUint256(toolId);
  const raw = await rpcCall(rpc, REGISTRY_ADDRESS, data);
  const hex = raw.slice(2);

  const tupleStart = Number(decodeUint256(hex, 0)) * 2;
  const creator = decodeAddress(hex, tupleStart);
  const manifestHash = decodeBytes32(hex, tupleStart + 128);
  const accessPredicate = decodeAddress(hex, tupleStart + 192);
  const metadataURI = decodeString(hex, tupleStart, tupleStart + 64);

  return { toolId, creator, metadataURI, manifestHash, accessPredicate };
}

export async function checkAccess(
  toolId: number,
  account: string,
  network: Network = "base",
): Promise<AccessCheckResult> {
  const rpc = getRpc(network);
  const data =
    SELECTORS.tryHasAccess +
    encodeUint256(toolId) +
    encodeAddress(account) +
    encodeUint256(3 * 32) +
    encodeBytes("0x");

  const raw = await rpcCall(rpc, REGISTRY_ADDRESS, data);
  const hex = raw.slice(2);
  return {
    supported: decodeUint256(hex, 0) !== 0n,
    granted: decodeUint256(hex, 64) !== 0n,
  };
}

export async function scanTools(
  network: Network = "base",
  options: { fetchManifests?: boolean; batchSize?: number } = {},
): Promise<{ state: RegistryState; tools: (ToolConfig & { manifest?: ToolManifest | null })[] }> {
  const { fetchManifests = false, batchSize = 2 } = options;
  const state = await getRegistryState(network);
  const tools: (ToolConfig & { manifest?: ToolManifest | null })[] = [];

  for (let batch = 1; batch <= state.toolCount; batch += batchSize) {
    if (batch > 1) await sleep(250);
    const ids: number[] = [];
    for (let i = batch; i < batch + batchSize && i <= state.toolCount; i++) ids.push(i);

    const results = await Promise.allSettled(
      ids.map(async (id) => {
        const config = await getToolConfig(id, network);
        let manifest: ToolManifest | null = null;
        if (fetchManifests && config.metadataURI) {
          manifest = await fetchManifest(config.metadataURI);
        }
        return { ...config, manifest };
      }),
    );

    for (const r of results) {
      if (r.status === "fulfilled") tools.push(r.value);
    }
  }

  return { state, tools };
}

export async function fetchManifest(uri: string): Promise<ToolManifest | null> {
  try {
    const res = await fetch(uri, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const json = await res.json();
    return {
      name: (json as any).name || (json as any).tool?.name || "",
      description: (json as any).description || (json as any).tool?.description || "",
      endpoint: (json as any).endpoint || (json as any).tool?.endpoint || (json as any).url,
      pricing: (json as any).pricing || (json as any).tool?.pricing,
      category: (json as any).category,
      tags: (json as any).tags,
      inputs: (json as any).inputs || (json as any).inputSchema,
      outputs: (json as any).outputs || (json as any).outputSchema,
    };
  } catch {
    return null;
  }
}

export function validateManifest(manifest: unknown): { valid: boolean; errors: string[] } {
  const result = ToolManifestSchema.safeParse(manifest);
  if (result.success) return { valid: true, errors: [] };
  return {
    valid: false,
    errors: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  };
}

// ─── Write operations (return unsigned calldata) ──────────────────────────────

function encodeStringForCalldata(s: string): string {
  const hex = Buffer.from(s, "utf8").toString("hex");
  const len = s.length;
  const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
  return encodeUint256(len) + padded;
}

export function buildRegisterToolCalldata(params: RegisterToolParams): {
  to: string;
  data: string;
  description: string;
} {
  const predicate = params.accessPredicate || ZERO_ADDRESS;
  const hashBytes = params.manifestHash.replace(/^0x/, "").padStart(64, "0");

  // registerTool(string metadataURI, bytes32 manifestHash, address accessPredicate)
  // ABI: selector + offset-to-string(96) + hash + predicate + string-data
  const stringData = encodeStringForCalldata(params.metadataURI);
  const data =
    SELECTORS.registerTool +
    encodeUint256(96) +           // offset to metadataURI string
    hashBytes +                    // manifestHash
    encodeAddress(predicate) +     // accessPredicate
    stringData;                    // metadataURI string data

  return {
    to: REGISTRY_ADDRESS,
    data: "0x" + data.replace(/^0x/, ""),
    description: `Register tool on ERC-8257 registry — metadata: ${params.metadataURI}`,
  };
}

export async function computeManifestHash(manifest: ToolManifest): Promise<string> {
  const json = JSON.stringify(manifest, Object.keys(manifest).sort());
  const data = new TextEncoder().encode(json);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
  return "0x" + hex;
}

// ─── Convenience: build a complete manifest from tool descriptor ──────────────

export interface ToolDescriptor {
  slug: string;
  name: string;
  description: string;
  endpoint: string;
  priceUsdc?: string;
  payTo?: string;
  network?: string;
  category?: string;
  tags?: string[];
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}

export function buildManifest(descriptor: ToolDescriptor): ToolManifest {
  const manifest: ToolManifest = {
    name: descriptor.name,
    description: descriptor.description,
  };

  if (descriptor.endpoint) manifest.endpoint = descriptor.endpoint;
  if (descriptor.category) manifest.category = descriptor.category;
  if (descriptor.tags) manifest.tags = descriptor.tags;
  if (descriptor.inputs) manifest.inputs = descriptor.inputs;
  if (descriptor.outputs) manifest.outputs = descriptor.outputs;

  if (descriptor.priceUsdc && descriptor.payTo) {
    manifest.pricing = {
      x402: {
        usdc: descriptor.priceUsdc,
        payTo: descriptor.payTo,
        network: descriptor.network || "base",
      },
    };
  }

  return manifest;
}

// ─── Full registration pipeline (read-only prep) ─────────────────────────────

export interface RegistrationPlan {
  manifest: ToolManifest;
  manifestHash: string;
  metadataURI: string;
  validation: { valid: boolean; errors: string[] };
  calldata: { to: string; data: string; description: string };
  accessPredicate: string;
  estimatedGasNote: string;
}

export async function planRegistration(
  descriptor: ToolDescriptor,
  options: { metadataURI?: string; accessPredicate?: string } = {},
): Promise<RegistrationPlan> {
  const manifest = buildManifest(descriptor);
  const validation = validateManifest(manifest);
  const manifestHash = await computeManifestHash(manifest);
  const metadataURI = options.metadataURI || `${descriptor.endpoint}/manifest`;
  const accessPredicate = options.accessPredicate || ZERO_ADDRESS;

  const calldata = buildRegisterToolCalldata({
    metadataURI,
    manifestHash,
    accessPredicate,
  });

  return {
    manifest,
    manifestHash,
    metadataURI,
    validation,
    calldata,
    accessPredicate,
    estimatedGasNote: "registerTool typically costs 80,000-120,000 gas on Base (~$0.01-0.03)",
  };
}
