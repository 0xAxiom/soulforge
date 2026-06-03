/**
 * Minimal wallet profiler for the A2A demo endpoint.
 *
 * Uses only public JSON-RPC — no API key required.
 * Reads ETH balance and transaction count from Base mainnet (or any
 * EVM-compatible chain via NEXT_PUBLIC_RPC_URL / RPC_URL env var).
 */

export interface WalletProfile {
  address: string;
  network: string;
  balanceEth: string;
  txCount: number;
  activityTier: "new" | "light" | "active" | "power";
  summary: string;
  queriedAt: string;
}

export type WalletProfileResult =
  | { ok: true; profile: WalletProfile }
  | { ok: false; error: string };

const TIER_THRESHOLDS = {
  new: 0,
  light: 5,
  active: 50,
  power: 250,
} as const;

function toActivityTier(txCount: number): WalletProfile["activityTier"] {
  if (txCount >= TIER_THRESHOLDS.power) return "power";
  if (txCount >= TIER_THRESHOLDS.active) return "active";
  if (txCount >= TIER_THRESHOLDS.light) return "light";
  return "new";
}

function weiToEth(hex: string): string {
  const wei = BigInt(hex);
  const eth = Number(wei) / 1e18;
  return eth.toFixed(6);
}

/** Extract the first 0x… address from a string (case-insensitive). */
export function extractAddress(text: string): string | null {
  const match = text.match(/0x[0-9a-fA-F]{40}/);
  return match ? match[0].toLowerCase() : null;
}

export async function profileWallet(
  address: string,
  opts?: { rpcUrl?: string; timeoutMs?: number }
): Promise<{ ok: true; profile: WalletProfile } | { ok: false; error: string }> {
  const rpcUrl = opts?.rpcUrl ?? process.env.RPC_URL ?? "https://mainnet.base.org";
  const timeoutMs = opts?.timeoutMs ?? 8_000;
  const network = rpcUrl.includes("sepolia") ? "base-sepolia" : rpcUrl.includes("base") ? "base" : "evm";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const [balanceRes, txCountRes] = await Promise.all([
      fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
        signal: controller.signal,
      }),
      fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_getTransactionCount", params: [address, "latest"] }),
        signal: controller.signal,
      }),
    ]);

    const [balanceJson, txCountJson] = await Promise.all([balanceRes.json(), txCountRes.json()]);

    if (balanceJson.error || txCountJson.error) {
      return { ok: false, error: balanceJson.error?.message ?? txCountJson.error?.message ?? "RPC error" };
    }

    const balanceEth = weiToEth(balanceJson.result as string);
    const txCount = parseInt(txCountJson.result as string, 16);
    const activityTier = toActivityTier(txCount);
    const summary = `${address} on ${network}. Balance: ${balanceEth} ETH. Transactions: ${txCount} (${activityTier}).`;

    return {
      ok: true,
      profile: {
        address,
        network,
        balanceEth,
        txCount,
        activityTier,
        summary,
        queriedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error" };
  } finally {
    clearTimeout(timer);
  }
}
