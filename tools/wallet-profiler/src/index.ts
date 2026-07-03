/**
 * Wallet Profiler
 *
 * Reads onchain history for a wallet address and returns an agent-digestible
 * summary: native balance, activity level, transaction count, first/last activity,
 * and an inferred activity tier.
 *
 * Supported networks: Base mainnet, Base Sepolia, Ethereum mainnet.
 * Uses public JSON-RPC endpoints — no API key required.
 * Extended data (token balances, recent transfers) uses Blockscout REST API.
 *
 * All operations are read-only. No private key, no signing, no side effects.
 */

import { z } from "zod";

// ─── Public schemas ───────────────────────────────────────────────────────────

export const SUPPORTED_NETWORKS = ["base", "base-sepolia", "ethereum"] as const;
export type NetworkId = (typeof SUPPORTED_NETWORKS)[number];

const NETWORK_CONFIG: Record<NetworkId, { rpc: string; blockscout: string; nativeSymbol: string; chainId: number }> = {
  base: {
    rpc: "https://mainnet.base.org",
    blockscout: "https://base.blockscout.com/api",
    nativeSymbol: "ETH",
    chainId: 8453
  },
  "base-sepolia": {
    rpc: "https://sepolia.base.org",
    blockscout: "https://base-sepolia.blockscout.com/api",
    nativeSymbol: "ETH",
    chainId: 84532
  },
  ethereum: {
    rpc: "https://cloudflare-eth.com",
    blockscout: "https://eth.blockscout.com/api",
    nativeSymbol: "ETH",
    chainId: 1
  }
};

export const WalletProfilerInputSchema = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Must be a valid EVM address (0x + 40 hex chars)"),
  network: z.enum(SUPPORTED_NETWORKS).default("base"),
  includeTokenBalances: z.boolean().default(false),
  includeRecentTx: z.boolean().default(false),
  recentTxLimit: z.number().int().min(1).max(25).default(5),
  timeoutMs: z.number().int().min(1000).max(30_000).default(10_000)
});

export type WalletProfilerInput = z.infer<typeof WalletProfilerInputSchema>;

/** Inferred activity level from tx count + recency */
export type ActivityTier = "inactive" | "light" | "active" | "power";

export interface TokenBalance {
  readonly symbol: string;
  readonly name: string;
  readonly contractAddress: string;
  readonly balance: string;
  readonly decimals: number;
}

export interface RecentTransaction {
  readonly hash: string;
  readonly blockNumber: number;
  readonly timestamp: string;
  readonly from: string;
  readonly to: string | null;
  readonly valueEth: string;
  readonly isInbound: boolean;
}

export interface WalletProfile {
  readonly address: string;
  readonly network: NetworkId;
  readonly nativeBalance: string;
  readonly nativeSymbol: string;
  readonly nativeBalanceWei: string;
  readonly transactionCount: number;
  readonly activityTier: ActivityTier;
  readonly isContract: boolean;
  readonly firstSeenBlock: number | null;
  readonly lastSeenBlock: number | null;
  readonly tokenBalances: readonly TokenBalance[];
  readonly recentTransactions: readonly RecentTransaction[];
  readonly riskFlags: readonly string[];
  readonly agentDigest: string;
  readonly summary: string;
  readonly fetchedAt: string;
  readonly errors: readonly string[];
}

export interface WalletProfilerResult {
  readonly ok: boolean;
  readonly profile: WalletProfile | null;
  readonly error: string | null;
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export async function profileWallet(rawInput: WalletProfilerInput): Promise<WalletProfilerResult> {
  const input = WalletProfilerInputSchema.parse(rawInput);
  const config = NETWORK_CONFIG[input.network];
  const errors: string[] = [];

  // ── Core RPC reads (balance + nonce + code) ───────────────────────────────
  const [balanceResult, nonceResult, codeResult] = await Promise.allSettled([
    rpcCall(config.rpc, "eth_getBalance", [input.address, "latest"], input.timeoutMs),
    rpcCall(config.rpc, "eth_getTransactionCount", [input.address, "latest"], input.timeoutMs),
    rpcCall(config.rpc, "eth_getCode", [input.address, "latest"], input.timeoutMs)
  ]);

  const balanceWei = settled(balanceResult, "0x0", errors, "eth_getBalance");
  const nonceHex = settled(nonceResult, "0x0", errors, "eth_getTransactionCount");
  const code = settled(codeResult, "0x", errors, "eth_getCode");

  const balanceBigInt = hexToBigInt(balanceWei);
  const txCount = Number(hexToBigInt(nonceHex));
  const codeStr: string = typeof code === "string" ? code : "0x";
  const isContract = codeStr !== "0x" && codeStr.length > 2;
  const nativeBalance = formatEther(balanceBigInt);

  // ── Optional: Blockscout token balances ───────────────────────────────────
  let tokenBalances: TokenBalance[] = [];
  if (input.includeTokenBalances) {
    try {
      tokenBalances = await fetchTokenBalances(config.blockscout, input.address, input.timeoutMs);
    } catch (err) {
      errors.push(`token_balances: ${errorMessage(err)}`);
    }
  }

  // ── Optional: recent transactions from Blockscout ─────────────────────────
  let recentTransactions: RecentTransaction[] = [];
  let firstSeenBlock: number | null = null;
  let lastSeenBlock: number | null = null;
  if (input.includeRecentTx || txCount > 0) {
    try {
      const txData = await fetchRecentTransactions(
        config.blockscout,
        input.address,
        input.recentTxLimit,
        input.timeoutMs
      );
      recentTransactions = txData.transactions;
      firstSeenBlock = txData.firstBlock;
      lastSeenBlock = txData.lastBlock;
    } catch (err) {
      errors.push(`recent_tx: ${errorMessage(err)}`);
    }
  }

  const activityTier = inferActivityTier(txCount, lastSeenBlock);
  const riskFlags = inferWalletRiskFlags({
    transactionCount: txCount,
    activityTier,
    isContract,
    tokenBalances,
    recentTransactions,
    errors
  });
  const agentDigest = buildWalletAgentDigest({
    address: input.address,
    network: input.network,
    nativeBalance,
    nativeSymbol: config.nativeSymbol,
    transactionCount: txCount,
    activityTier,
    isContract,
    tokenBalances,
    recentTransactions,
    riskFlags
  });
  const summary = buildSummary(input.address, nativeBalance, config.nativeSymbol, txCount, activityTier, isContract, tokenBalances.length);

  const profile: WalletProfile = {
    address: input.address,
    network: input.network,
    nativeBalance,
    nativeSymbol: config.nativeSymbol,
    nativeBalanceWei: balanceBigInt.toString(10),
    transactionCount: txCount,
    activityTier,
    isContract,
    firstSeenBlock,
    lastSeenBlock,
    tokenBalances,
    recentTransactions,
    riskFlags,
    agentDigest,
    summary,
    fetchedAt: new Date().toISOString(),
    errors
  };

  return { ok: true, profile, error: null };
}

// ─── JSON-RPC ─────────────────────────────────────────────────────────────────

async function rpcCall(endpoint: string, method: string, params: unknown[], timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message ?? "RPC error");
    return json.result ?? null;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Blockscout helpers ───────────────────────────────────────────────────────

interface BlockscoutTokenItem {
  token: { symbol?: string; name?: string; address?: string; decimals?: string };
  value?: string;
}

async function fetchTokenBalances(baseUrl: string, address: string, timeoutMs: number): Promise<TokenBalance[]> {
  const url = `${baseUrl}?module=account&action=tokenlist&address=${address}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    const json = (await res.json()) as { status?: string; result?: BlockscoutTokenItem[] };
    if (json.status !== "1" || !Array.isArray(json.result)) return [];
    return json.result.slice(0, 20).map((item) => ({
      symbol: item.token.symbol ?? "UNKNOWN",
      name: item.token.name ?? "",
      contractAddress: item.token.address ?? "",
      balance: item.value ?? "0",
      decimals: parseInt(item.token.decimals ?? "18", 10)
    }));
  } finally {
    clearTimeout(timer);
  }
}

interface BlockscoutTxItem {
  hash?: string;
  blockNumber?: string;
  timeStamp?: string;
  from?: string;
  to?: string;
  value?: string;
}

async function fetchRecentTransactions(
  baseUrl: string,
  address: string,
  limit: number,
  timeoutMs: number
): Promise<{ transactions: RecentTransaction[]; firstBlock: number | null; lastBlock: number | null }> {
  const url = `${baseUrl}?module=account&action=txlist&address=${address}&sort=desc&page=1&offset=${String(limit)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    const json = (await res.json()) as { status?: string; result?: BlockscoutTxItem[] };
    if (json.status !== "1" || !Array.isArray(json.result)) {
      return { transactions: [], firstBlock: null, lastBlock: null };
    }
    const items = json.result;
    const transactions: RecentTransaction[] = items.map((tx) => {
      const valueWei = BigInt(tx.value ?? "0");
      return {
        hash: tx.hash ?? "",
        blockNumber: parseInt(tx.blockNumber ?? "0", 10),
        timestamp: tx.timeStamp ? new Date(parseInt(tx.timeStamp, 10) * 1000).toISOString() : "",
        from: tx.from ?? "",
        to: tx.to ?? null,
        valueEth: formatEther(valueWei),
        isInbound: (tx.to ?? "").toLowerCase() === address.toLowerCase()
      };
    });
    const blockNumbers = transactions.map((t) => t.blockNumber).filter((n) => n > 0);
    const lastBlock = blockNumbers.length > 0 ? Math.max(...blockNumbers) : null;
    const firstBlock = blockNumbers.length > 0 ? Math.min(...blockNumbers) : null;
    return { transactions, firstBlock, lastBlock };
  } finally {
    clearTimeout(timer);
  }
}

// ─── Inference ────────────────────────────────────────────────────────────────

function inferActivityTier(txCount: number, lastSeenBlock: number | null): ActivityTier {
  if (txCount === 0) return "inactive";
  if (txCount < 10) return "light";
  if (txCount < 100) return "active";
  return "power";
}

function buildSummary(
  address: string,
  balance: string,
  symbol: string,
  txCount: number,
  tier: ActivityTier,
  isContract: boolean,
  tokenCount: number
): string {
  const kind = isContract ? "contract" : "EOA";
  const tokenNote = tokenCount > 0 ? `, ${String(tokenCount)} token(s)` : "";
  return `${address} is a ${kind} on this network. Balance: ${balance} ${symbol}. Transactions: ${String(txCount)} (${tier} user${tokenNote}).`;
}

export interface WalletDigestInput {
  readonly address: string;
  readonly network: NetworkId;
  readonly nativeBalance: string;
  readonly nativeSymbol: string;
  readonly transactionCount: number;
  readonly activityTier: ActivityTier;
  readonly isContract: boolean;
  readonly tokenBalances: readonly TokenBalance[];
  readonly recentTransactions: readonly RecentTransaction[];
  readonly riskFlags: readonly string[];
}

export interface WalletRiskInput {
  readonly transactionCount: number;
  readonly activityTier: ActivityTier;
  readonly isContract: boolean;
  readonly tokenBalances: readonly TokenBalance[];
  readonly recentTransactions: readonly RecentTransaction[];
  readonly errors: readonly string[];
}

export function inferWalletRiskFlags(input: WalletRiskInput): string[] {
  const flags: string[] = [];
  if (input.transactionCount === 0) flags.push("no_transaction_history");
  if (input.transactionCount > 0 && input.transactionCount < 3) flags.push("thin_history");
  if (input.isContract) flags.push("contract_account");
  if (input.errors.length > 0) flags.push("partial_profile");
  if (input.recentTransactions.length > 0) {
    const inbound = input.recentTransactions.filter((tx) => tx.isInbound).length;
    const outbound = input.recentTransactions.length - inbound;
    if (outbound === 0 && inbound > 0) flags.push("recent_inbound_only");
    if (inbound === 0 && outbound > 0) flags.push("recent_outbound_only");
  }
  if (input.tokenBalances.length >= 10) flags.push("many_token_positions");
  return flags;
}

export function buildWalletAgentDigest(input: WalletDigestInput): string {
  const kind = input.isContract ? "contract" : "EOA";
  const recent = input.recentTransactions.length > 0
    ? `${String(input.recentTransactions.length)} recent tx sample (${String(input.recentTransactions.filter((tx) => tx.isInbound).length)} inbound)`
    : "no recent tx sample";
  const tokens = input.tokenBalances.length > 0
    ? input.tokenBalances.slice(0, 5).map((token) => token.symbol).join(", ")
    : "no token balances loaded";
  const flags = input.riskFlags.length > 0 ? input.riskFlags.join(", ") : "none";
  return `${input.network} ${kind} ${input.address}: ${input.nativeBalance} ${input.nativeSymbol}, ${String(input.transactionCount)} txs (${input.activityTier}), ${recent}. Tokens: ${tokens}. Risk flags: ${flags}.`;
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function hexToBigInt(hex: unknown): bigint {
  if (typeof hex !== "string") return 0n;
  const clean = hex.startsWith("0x") ? hex : `0x${hex}`;
  try {
    return BigInt(clean);
  } catch {
    return 0n;
  }
}

function formatEther(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const remainder = wei % 10n ** 18n;
  const decimals = remainder.toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "") || "0";
  return `${whole.toString()}.${decimals}`;
}

function settled<T>(result: PromiseSettledResult<unknown>, fallback: T, errors: string[], label: string): T {
  if (result.status === "fulfilled") return result.value as T;
  errors.push(`${label}: ${errorMessage(result.reason)}`);
  return fallback;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
