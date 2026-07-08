/**
 * examples/bankr-filter.ts
 *
 * Shows how to use CapabilityFilter to gate the bankr tool pool by network.
 * The bankr module declares network scope in its README; this wraps it.
 *
 * Run: tsx tools/network-capability-filter/examples/bankr-filter.ts
 */

import { CapabilityFilter, filterByNetwork, getKnownNetwork } from "../src/index.js";
import { MemoryObservabilitySink } from "../../../observability/src/jsonl.js";

// ----- Tool pool: reflect bankr's declared network scope -----
// (source: tools/bankr/README.md — Network Scope table)
const bankrTools = [
  {
    name: "price",
    description: "Current on-chain token price via Bankr",
    networks: ["base", "base-sepolia"],
  },
  {
    name: "portfolio",
    description: "Agent wallet portfolio summary",
    networks: ["base", "base-sepolia"],
  },
  {
    name: "swap",
    description: "Token swap via Bankr Agent API",
    networks: ["base", "base-sepolia"],
  },
  {
    name: "deployToken",
    description: "Deploy ERC-20 via Clanker/Bankr — Base mainnet only",
    networks: ["base"],
  },
  {
    name: "robinhoodWalletProfiler",
    description: "Read wallet state on Robinhood Chain Testnet",
    networks: ["robinhood-testnet"],
  },
] as const;

// ----- 1. Pure function — no side effects -----
console.log("=== filterByNetwork (pure) ===");

const sepoliaResult = filterByNetwork(bankrTools, "base-sepolia");
console.log(
  "Available on base-sepolia:",
  sepoliaResult.available.map((t) => t.name)
);
// => ["price", "portfolio", "swap"]

console.log("Pruned:");
for (const p of sepoliaResult.pruned) {
  console.log(" ", p.reason);
}
// => Tool "deployToken" does not support network "base-sepolia". Supported: base

// ----- 2. CapabilityFilter with observability -----
console.log("\n=== CapabilityFilter (stateful + obs) ===");

const obs = new MemoryObservabilitySink();
const filter = new CapabilityFilter(bankrTools, obs);

// Validate pool before use — surface misconfigured tools
const report = filter.validate();
console.log("Pool valid:", report.valid);
if (!report.valid) {
  console.error("Issues:", report.issues);
}

// Mainnet: all four tools available
const mainnetTools = filter.availableFor("base");
console.log(
  "Available on base:",
  mainnetTools.map((t) => t.name)
);
// => ["price", "portfolio", "swap", "deployToken"]

// Sepolia: three tools, deployToken pruned
const sepoliaTools = filter.availableFor("base-sepolia");
console.log(
  "Available on base-sepolia:",
  sepoliaTools.map((t) => t.name)
);
// => ["price", "portfolio", "swap"]

// Unknown network: all pruned
const unknownTools = filter.availableFor("solana");
console.log(
  "Available on solana:",
  unknownTools.map((t) => t.name)
);
// => []

// Robinhood Chain Testnet: aliases, CAIP-2 ids, and numeric chain ids normalize.
const robinhoodNetwork = getKnownNetwork("eip155:46630");
const robinhoodTools = filter.availableFor("rh-testnet");
console.log("\nRobinhood Chain Testnet RPC:", robinhoodNetwork?.rpcUrls[0]);
console.log(
  "Available on rh-testnet:",
  robinhoodTools.map((t) => t.name)
);
// => ["robinhoodWalletProfiler"]

// Observability: pruning events are recorded
const events = obs.read();
console.log(`\nObs events emitted: ${String(events.length)}`);
for (const ev of events) {
  const attrs = ev.attributes;
  const network = typeof attrs?.["network"] === "string" ? attrs["network"] : "unknown";
  const prunedCount = typeof attrs?.["pruned_count"] === "number" ? attrs["pruned_count"] : 0;
  console.log(`  [${ev.name}] network=${network} pruned=${String(prunedCount)}`);
}
