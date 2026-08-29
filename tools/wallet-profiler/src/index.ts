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
  readonly flowSummary: WalletFlowSummary;
  readonly recencySummary: WalletRecencySummary;
  readonly behaviorSummary: WalletBehaviorSummary;
  readonly authoritySummary: WalletAuthoritySummary;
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

  const activityTier = inferActivityTier(txCount);
  const riskFlags = inferWalletRiskFlags({
    transactionCount: txCount,
    activityTier,
    isContract,
    tokenBalances,
    recentTransactions,
    errors
  });
  const flowSummary = summarizeWalletFlow(input.address, recentTransactions);
  const recencySummary = summarizeWalletRecency(recentTransactions);
  const behaviorSummary = classifyWalletBehavior({
    transactionCount: txCount,
    activityTier,
    isContract,
    tokenBalances,
    riskFlags,
    flowSummary
  });
  const authoritySummary = assessWalletAuthority({
    nativeBalanceWei: balanceBigInt.toString(10),
    transactionCount: txCount,
    isContract,
    riskFlags,
    flowSummary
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
    riskFlags,
    flowSummary,
    recencySummary,
    behaviorSummary,
    authoritySummary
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
    flowSummary,
    recencySummary,
    behaviorSummary,
    authoritySummary,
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
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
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
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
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
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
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

function inferActivityTier(txCount: number): ActivityTier {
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
  readonly flowSummary?: WalletFlowSummary;
  readonly recencySummary?: WalletRecencySummary;
  readonly behaviorSummary?: WalletBehaviorSummary;
  readonly authoritySummary?: WalletAuthoritySummary;
}

export type WalletFlowDirection = "inbound_only" | "outbound_only" | "mixed" | "none";

export interface WalletCounterpartySummary {
  readonly address: string;
  readonly interactions: number;
  readonly inbound: number;
  readonly outbound: number;
  readonly totalValueEth: string;
}

export interface WalletFlowSummary {
  readonly direction: WalletFlowDirection;
  readonly sampledTransactions: number;
  readonly inboundCount: number;
  readonly outboundCount: number;
  readonly uniqueCounterparties: number;
  readonly topCounterparties: readonly WalletCounterpartySummary[];
  readonly digest: string;
}

export type WalletRecencyTier = "fresh" | "recent" | "stale" | "unknown";

export interface WalletRecencySummary {
  readonly tier: WalletRecencyTier;
  readonly newestTimestamp: string | null;
  readonly oldestTimestamp: string | null;
  readonly newestAgeDays: number | null;
  readonly sampledTransactions: number;
  readonly malformedTimestamps: number;
  readonly digest: string;
}

export interface WalletRiskInput {
  readonly transactionCount: number;
  readonly activityTier: ActivityTier;
  readonly isContract: boolean;
  readonly tokenBalances: readonly TokenBalance[];
  readonly recentTransactions: readonly RecentTransaction[];
  readonly errors: readonly string[];
}

export type WalletBehaviorTag =
  | "new_wallet"
  | "thin_history"
  | "active_eoa"
  | "power_user"
  | "contract_wallet"
  | "inbound_sink"
  | "outbound_sender"
  | "two_way_flow"
  | "token_collector"
  | "partial_profile";

export interface WalletBehaviorInput {
  readonly transactionCount: number;
  readonly activityTier: ActivityTier;
  readonly isContract: boolean;
  readonly tokenBalances: readonly TokenBalance[];
  readonly riskFlags: readonly string[];
  readonly flowSummary: WalletFlowSummary;
}

export interface WalletRecencyInput {
  readonly recentTransactions: readonly RecentTransaction[];
  readonly now?: Date;
}

export interface WalletBehaviorSummary {
  readonly primaryUseCase: "unknown" | "cold_wallet" | "active_eoa" | "contract_account" | "collector" | "flow_sink" | "flow_sender";
  readonly confidence: "low" | "medium" | "high";
  readonly tags: readonly WalletBehaviorTag[];
  readonly plannerNotes: readonly string[];
  readonly digest: string;
}

export type WalletAuthorityStatus = "eoa_possible" | "contract_control_required" | "unknown_unfunded" | "needs_verification";

export interface WalletAuthorityInput {
  readonly nativeBalanceWei: string;
  readonly transactionCount: number;
  readonly isContract: boolean;
  readonly riskFlags: readonly string[];
  readonly flowSummary: WalletFlowSummary;
}

export interface WalletAuthoritySummary {
  readonly status: WalletAuthorityStatus;
  readonly canLikelySign: boolean;
  readonly outboundReady: boolean;
  readonly caveats: readonly string[];
  readonly digest: string;
}

export function summarizeWalletFlow(address: string, recentTransactions: readonly RecentTransaction[]): WalletFlowSummary {
  const lowerAddress = address.toLowerCase();
  const counters = new Map<string, { inbound: number; outbound: number; totalWei: bigint }>();
  let inboundCount = 0;
  let outboundCount = 0;

  for (const tx of recentTransactions) {
    const isInbound = tx.isInbound;
    if (isInbound) inboundCount += 1;
    else outboundCount += 1;

    const counterparty = isInbound ? tx.from : (tx.to ?? "unknown");
    const normalized = counterparty.toLowerCase() === lowerAddress ? "self" : counterparty.toLowerCase();
    const prior = counters.get(normalized) ?? { inbound: 0, outbound: 0, totalWei: 0n };
    const valueWei = parseEthToWei(tx.valueEth);
    counters.set(normalized, {
      inbound: prior.inbound + (isInbound ? 1 : 0),
      outbound: prior.outbound + (isInbound ? 0 : 1),
      totalWei: prior.totalWei + valueWei
    });
  }

  const direction: WalletFlowDirection = recentTransactions.length === 0
    ? "none"
    : inboundCount > 0 && outboundCount > 0
      ? "mixed"
      : inboundCount > 0
        ? "inbound_only"
        : "outbound_only";

  const topCounterparties = Array.from(counters.entries())
    .map(([counterpartyAddress, counts]) => ({
      address: counterpartyAddress,
      interactions: counts.inbound + counts.outbound,
      inbound: counts.inbound,
      outbound: counts.outbound,
      totalValueEth: formatEther(counts.totalWei)
    }))
    .sort((a, b) => {
      if (b.interactions !== a.interactions) return b.interactions - a.interactions;
      const valueDelta = parseEthToWei(b.totalValueEth) - parseEthToWei(a.totalValueEth);
      if (valueDelta !== 0n) return valueDelta > 0n ? 1 : -1;
      return a.address.localeCompare(b.address);
    })
    .slice(0, 5);

  const digest = buildWalletFlowDigest(direction, recentTransactions.length, inboundCount, outboundCount, topCounterparties);

  return {
    direction,
    sampledTransactions: recentTransactions.length,
    inboundCount,
    outboundCount,
    uniqueCounterparties: counters.size,
    topCounterparties,
    digest
  };
}

function isWalletRecencyInput(input: readonly RecentTransaction[] | WalletRecencyInput): input is WalletRecencyInput {
  return !Array.isArray(input);
}

export function summarizeWalletRecency(input: readonly RecentTransaction[] | WalletRecencyInput): WalletRecencySummary {
  const hasOptions = isWalletRecencyInput(input);
  const recentTransactions = hasOptions ? input.recentTransactions : input;
  const nowMs = hasOptions && input.now ? input.now.getTime() : Date.now();
  const validTimes: number[] = recentTransactions
    .map((tx) => Date.parse(tx.timestamp))
    .filter((time) => Number.isFinite(time))
    .sort((a, b) => a - b);
  const malformedTimestamps = recentTransactions.length - validTimes.length;

  if (validTimes.length === 0) {
    return {
      tier: "unknown",
      newestTimestamp: null,
      oldestTimestamp: null,
      newestAgeDays: null,
      sampledTransactions: recentTransactions.length,
      malformedTimestamps,
      digest: recentTransactions.length === 0
        ? "no timestamped recent activity sample"
        : `no parseable timestamps in ${String(recentTransactions.length)} sampled txs`
    };
  }

  const oldest = validTimes[0] ?? 0;
  const newest = validTimes[validTimes.length - 1] ?? oldest;
  const newestAgeDays = Math.max(0, Math.floor((nowMs - newest) / 86_400_000));
  const tier: WalletRecencyTier = newestAgeDays <= 7 ? "fresh" : newestAgeDays <= 90 ? "recent" : "stale";
  const malformedText = malformedTimestamps > 0 ? `; ${String(malformedTimestamps)} malformed timestamp${malformedTimestamps === 1 ? "" : "s"}` : "";

  return {
    tier,
    newestTimestamp: new Date(newest).toISOString(),
    oldestTimestamp: new Date(oldest).toISOString(),
    newestAgeDays,
    sampledTransactions: recentTransactions.length,
    malformedTimestamps,
    digest: `${tier}; newest sampled tx ${String(newestAgeDays)} day${newestAgeDays === 1 ? "" : "s"} old across ${String(recentTransactions.length)} sampled txs${malformedText}`
  };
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

export function classifyWalletBehavior(input: WalletBehaviorInput): WalletBehaviorSummary {
  const tags: WalletBehaviorTag[] = [];
  const plannerNotes: string[] = [];

  if (input.transactionCount === 0) tags.push("new_wallet");
  if (input.riskFlags.includes("thin_history")) tags.push("thin_history");
  if (input.activityTier === "active" && !input.isContract) tags.push("active_eoa");
  if (input.activityTier === "power") tags.push("power_user");
  if (input.isContract) tags.push("contract_wallet");
  if (input.flowSummary.direction === "inbound_only") tags.push("inbound_sink");
  if (input.flowSummary.direction === "outbound_only") tags.push("outbound_sender");
  if (input.flowSummary.direction === "mixed") tags.push("two_way_flow");
  if (input.tokenBalances.length >= 3) tags.push("token_collector");
  if (input.riskFlags.includes("partial_profile")) tags.push("partial_profile");

  if (input.transactionCount === 0) plannerNotes.push("Treat this as an unfunded or newly created wallet until another funding signal exists.");
  if (input.riskFlags.includes("thin_history")) plannerNotes.push("Ask for stronger provenance before using this wallet as a trust signal.");
  if (input.isContract) plannerNotes.push("Do not assume EOA signing ability; route calls through contract-wallet or account-abstraction paths.");
  if (input.flowSummary.direction === "inbound_only") plannerNotes.push("Recent sample only receives funds; verify spend authority separately before planning outbound actions.");
  if (input.flowSummary.direction === "outbound_only") plannerNotes.push("Recent sample only sends funds; check replenishment or funding source before paid workflows.");
  if (input.riskFlags.includes("partial_profile")) plannerNotes.push("Profile is partial because one or more upstream reads failed; keep confidence bounded.");

  const primaryUseCase = inferPrimaryUseCase(input, tags);
  const confidence = inferBehaviorConfidence(input, tags);
  const digest = buildWalletBehaviorDigest(primaryUseCase, confidence, tags);

  return { primaryUseCase, confidence, tags, plannerNotes, digest };
}

export function assessWalletAuthority(input: WalletAuthorityInput): WalletAuthoritySummary {
  const caveats: string[] = [];
  const hasNativeBalance = parseWeiDecimal(input.nativeBalanceWei) > 0n;
  const partial = input.riskFlags.includes("partial_profile");

  if (partial) caveats.push("Profile is partial; verify current balance and nonce before planning paid or signing work.");
  if (input.riskFlags.includes("thin_history")) caveats.push("Thin history is weak evidence of wallet control.");
  if (input.flowSummary.direction === "inbound_only") caveats.push("Recent flow is inbound-only; do not infer spend authority from deposits.");
  if (!hasNativeBalance) caveats.push("No native balance observed; outbound gas spend is not ready from this profile alone.");

  let status: WalletAuthorityStatus;
  if (input.isContract) {
    status = "contract_control_required";
    caveats.push("Contract account requires an account-abstraction or contract-specific control path.");
  } else if (input.transactionCount === 0 && !hasNativeBalance) {
    status = "unknown_unfunded";
  } else if (partial || input.flowSummary.direction === "inbound_only") {
    status = "needs_verification";
  } else {
    status = "eoa_possible";
  }

  const canLikelySign = status === "eoa_possible" || status === "needs_verification";
  const outboundReady = status === "eoa_possible" && hasNativeBalance && !partial;
  const digest = buildWalletAuthorityDigest(status, canLikelySign, outboundReady, caveats);

  return { status, canLikelySign, outboundReady, caveats, digest };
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
  const flow = input.flowSummary ? ` Flow: ${input.flowSummary.digest}` : "";
  const recency = input.recencySummary ? ` Recency: ${input.recencySummary.digest}.` : "";
  const behavior = input.behaviorSummary ? ` Behavior: ${input.behaviorSummary.digest}.` : "";
  const authority = input.authoritySummary ? ` Authority: ${input.authoritySummary.digest}.` : "";
  return `${input.network} ${kind} ${input.address}: ${input.nativeBalance} ${input.nativeSymbol}, ${String(input.transactionCount)} txs (${input.activityTier}), ${recent}. Tokens: ${tokens}. Risk flags: ${flags}.${flow}${recency}${behavior}${authority}`;
}

function buildWalletAuthorityDigest(
  status: WalletAuthorityStatus,
  canLikelySign: boolean,
  outboundReady: boolean,
  caveats: readonly string[]
): string {
  const caveatText = caveats.length > 0 ? `; ${String(caveats.length)} caveat${caveats.length === 1 ? "" : "s"}` : "";
  return `${status}; sign=${String(canLikelySign)}; outbound=${String(outboundReady)}${caveatText}`;
}

function inferPrimaryUseCase(input: WalletBehaviorInput, tags: readonly WalletBehaviorTag[]): WalletBehaviorSummary["primaryUseCase"] {
  if (input.isContract) return "contract_account";
  if (input.transactionCount === 0) return "cold_wallet";
  if (tags.includes("token_collector")) return "collector";
  if (input.flowSummary.direction === "inbound_only") return "flow_sink";
  if (input.flowSummary.direction === "outbound_only") return "flow_sender";
  if (input.activityTier === "active" || input.activityTier === "power") return "active_eoa";
  return "unknown";
}

function inferBehaviorConfidence(input: WalletBehaviorInput, tags: readonly WalletBehaviorTag[]): WalletBehaviorSummary["confidence"] {
  if (tags.includes("partial_profile") || input.transactionCount === 0) return "low";
  if (input.flowSummary.sampledTransactions >= 3 || input.tokenBalances.length > 0 || input.activityTier === "power") return "high";
  return "medium";
}

function buildWalletBehaviorDigest(
  primaryUseCase: WalletBehaviorSummary["primaryUseCase"],
  confidence: WalletBehaviorSummary["confidence"],
  tags: readonly WalletBehaviorTag[]
): string {
  const tagText = tags.length > 0 ? tags.join(", ") : "no behavior tags";
  return `${primaryUseCase} (${confidence} confidence; ${tagText})`;
}

function buildWalletFlowDigest(
  direction: WalletFlowDirection,
  sampledTransactions: number,
  inboundCount: number,
  outboundCount: number,
  topCounterparties: readonly WalletCounterpartySummary[]
): string {
  if (sampledTransactions === 0) return "no recent flow sample";
  const top = topCounterparties[0];
  const topText = top
    ? `top counterparty ${shortAddress(top.address)} (${String(top.interactions)} interaction${top.interactions === 1 ? "" : "s"})`
    : "no counterparty identified";
  return `${direction}; ${String(inboundCount)} inbound / ${String(outboundCount)} outbound across ${String(sampledTransactions)} sampled txs; ${topText}`;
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

function parseEthToWei(valueEth: string): bigint {
  const trimmed = valueEth.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return 0n;
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const paddedFraction = fraction.padEnd(18, "0").slice(0, 18);
  return BigInt(whole) * 10n ** 18n + BigInt(paddedFraction || "0");
}

function parseWeiDecimal(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return 0n;
  return BigInt(trimmed);
}

function shortAddress(address: string): string {
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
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
