/**
 * Wallet Profiler demo
 *
 * Fetches a public wallet's onchain profile on Base mainnet.
 * Vitalik's address is used as a read-only example.
 *
 * Run: tsx tools/wallet-profiler/examples/demo.ts
 */

import { profileWallet } from "../src/index.js";

const VITALIK = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

async function main(): Promise<void> {
  console.log("Fetching wallet profile...\n");

  const result = await profileWallet({
    address: VITALIK,
    network: "base",
    includeTokenBalances: false,
    includeRecentTx: true,
    recentTxLimit: 3,
    timeoutMs: 12_000
  });

  if (!result.ok || !result.profile) {
    console.error("Error:", result.error);
    process.exit(1);
  }

  const p = result.profile;
  console.log("─── Wallet Profile ───────────────────────────────────────");
  console.log(`Address:       ${p.address}`);
  console.log(`Network:       ${p.network}`);
  console.log(`Balance:       ${p.nativeBalance} ${p.nativeSymbol}`);
  console.log(`Tx Count:      ${String(p.transactionCount)}`);
  console.log(`Activity Tier: ${p.activityTier}`);
  console.log(`Is Contract:   ${String(p.isContract)}`);
  console.log(`Last Block:    ${String(p.lastSeenBlock ?? "unknown")}`);

  if (p.recentTransactions.length > 0) {
    console.log("\n─── Recent Transactions ──────────────────────────────────");
    for (const tx of p.recentTransactions) {
      const dir = tx.isInbound ? "←" : "→";
      console.log(`  ${dir} ${tx.hash.slice(0, 12)}… | ${tx.valueEth} ETH | ${tx.timestamp.slice(0, 10)}`);
    }
  }

  if (p.errors.length > 0) {
    console.log("\n─── Errors ───────────────────────────────────────────────");
    for (const e of p.errors) console.log(`  ⚠ ${e}`);
  }

  console.log("\n─── Agent Digest ─────────────────────────────────────────");
  console.log(p.agentDigest);
  console.log(`Risk Flags: ${p.riskFlags.length > 0 ? p.riskFlags.join(", ") : "none"}`);
  console.log(`Flow:       ${p.flowSummary.digest}`);
  console.log(`Recency:    ${p.recencySummary.digest}`);
  console.log(`Behavior:   ${p.behaviorSummary.digest}`);
  console.log(`Authority:  ${p.authoritySummary.digest}`);
  if (p.authoritySummary.caveats.length > 0) {
    console.log("Authority caveats:");
    for (const caveat of p.authoritySummary.caveats) console.log(`  • ${caveat}`);
  }
  if (p.behaviorSummary.plannerNotes.length > 0) {
    console.log("Planner notes:");
    for (const note of p.behaviorSummary.plannerNotes) console.log(`  • ${note}`);
  }
  console.log(`\nFetched at: ${p.fetchedAt}`);
}

void main();
