/**
 * registry-scanner demo — live scan of ERC-8257 registry on Base.
 *
 * Run: npx tsx tools/registry-scanner/examples/demo.ts
 * Run (no access checks): npx tsx tools/registry-scanner/examples/demo.ts --no-access
 * Run (no manifests):     npx tsx tools/registry-scanner/examples/demo.ts --no-manifests
 *
 * Uses Axiom's wallet address as the agent address.
 * Prints the agent-digestible tool list, then the compact summary.
 */

import { scanAccessibleTools, formatForAgent, summarizeScan } from "../src/index.js";

const AXIOM_ADDRESS = "0xef2cc7d15d3421629f93ffa39727f14179f31c75";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const noAccess = args.includes("--no-access");
  const noManifests = args.includes("--no-manifests");

  console.log("═══ ERC-8257 Registry Scanner Demo ═══\n");
  console.log(`Agent:           ${AXIOM_ADDRESS}`);
  console.log(`Network:         base`);
  console.log(`Check access:    ${!noAccess}`);
  console.log(`Fetch manifests: ${!noManifests}`);
  console.log("");

  const started = Date.now();

  const result = await scanAccessibleTools(AXIOM_ADDRESS, {
    network: "base",
    checkAccess: !noAccess,
    fetchManifests: !noManifests,
    batchSize: 3,
  });

  const elapsed = Date.now() - started;

  console.log("─── Agent-digestible tool list ───\n");
  console.log(formatForAgent(result));
  console.log("\n─── Scan summary ───\n");
  console.log(JSON.stringify(summarizeScan(result), null, 2));
  console.log(`\nScan completed in ${elapsed}ms`);
}

main().catch((err) => {
  console.error("Demo failed:", err);
  process.exit(1);
});
