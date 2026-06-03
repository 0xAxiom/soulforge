/**
 * ERC-8257 Tool Registry demo — scan, lookup, plan registration.
 *
 * Run: npx tsx tools/tool-registry/examples/demo.ts
 */

import {
  getRegistryState,
  getToolConfig,
  checkAccess,
  fetchManifest,
  validateManifest,
  planRegistration,
  REGISTRY_ADDRESS,
  ZERO_ADDRESS,
} from "../src/index.js";

async function main() {
  console.log("═══ ERC-8257 Tool Registry Demo ═══\n");

  // 1. Registry state
  console.log("1. Registry state (Base)");
  const state = await getRegistryState("base");
  console.log(`   ${state.name} v${state.version}`);
  console.log(`   ${state.toolCount} tools registered`);
  console.log(`   Contract: ${REGISTRY_ADDRESS}\n`);

  // 2. Inspect a tool
  console.log("2. Tool #9 (first Axiom tool)");
  try {
    const config = await getToolConfig(9, "base");
    console.log(`   Creator:   ${config.creator}`);
    console.log(`   Metadata:  ${config.metadataURI}`);
    console.log(`   Hash:      ${config.manifestHash.slice(0, 18)}...`);
    console.log(`   Predicate: ${config.accessPredicate === ZERO_ADDRESS ? "open" : config.accessPredicate}`);

    if (config.metadataURI) {
      const manifest = await fetchManifest(config.metadataURI);
      if (manifest) {
        console.log(`   Name:      ${manifest.name}`);
        console.log(`   Endpoint:  ${manifest.endpoint || "n/a"}`);
        const validation = validateManifest(manifest);
        console.log(`   Valid:     ${validation.valid}${validation.errors.length ? " — " + validation.errors.join(", ") : ""}`);
      }
    }
  } catch (e: any) {
    console.log(`   Error: ${e.message}`);
  }

  // 3. Access check
  console.log("\n3. Access check — tool #9, address 0x523E...");
  try {
    const access = await checkAccess(9, "0x523Eff3dB03938eaa31a5a6FBd41E3B9d23edde5", "base");
    console.log(`   Predicate active: ${access.supported}`);
    console.log(`   Granted:          ${access.granted}`);
  } catch (e: any) {
    console.log(`   Error: ${e.message}`);
  }

  // 4. Plan a new registration
  console.log("\n4. Plan registration (dry run)");
  const plan = await planRegistration({
    slug: "example-tool",
    name: "Example Tool",
    description: "Demo tool for ERC-8257 registration",
    endpoint: "https://example.com/api/tools/example-tool",
    priceUsdc: "0.01",
    payTo: "0x523Eff3dB03938eaa31a5a6FBd41E3B9d23edde5",
    network: "base",
    category: "demo",
    tags: ["example", "demo"],
  });

  console.log(`   Manifest valid:  ${plan.validation.valid}`);
  console.log(`   Hash:            ${plan.manifestHash.slice(0, 18)}...`);
  console.log(`   Metadata URI:    ${plan.metadataURI}`);
  console.log(`   Predicate:       ${plan.accessPredicate === ZERO_ADDRESS ? "open (no gate)" : plan.accessPredicate}`);
  console.log(`   Calldata to:     ${plan.calldata.to}`);
  console.log(`   Calldata length: ${plan.calldata.data.length} hex chars`);
  console.log(`   Gas estimate:    ${plan.estimatedGasNote}`);

  console.log("\n═══ Done ═══");
}

main().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
