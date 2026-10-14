/**
 * Static registry-scanner brief demo — no RPC calls.
 *
 * Run: npx tsx tools/registry-scanner/examples/static-brief.ts
 */

import {
  createToolBrief,
  createToolInvocationPlan,
  createToolInvocationReceipt,
  formatToolBrief,
  formatToolInvocationInputReport,
  formatToolInvocationPlan,
  formatToolInvocationReceipt,
  validateToolInvocationInput,
} from "../src/index.js";
import type { ScanResult } from "../src/index.js";

const scan: ScanResult = {
  agentAddress: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
  network: "base",
  registryToolCount: 3,
  inaccessibleCount: 0,
  scannedAt: "2026-07-10T00:00:00.000Z",
  errors: [],
  accessible: [
    {
      toolId: 1,
      creator: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
      metadataURI: "https://agentic.clawbots.org/manifests/wallet-profiler.json",
      accessGranted: true,
      manifest: {
        name: "wallet-profiler",
        description: "Summarize wallet balances, activity, and onchain behavior.",
        endpoint: "https://agentic.clawbots.org/api/wallet-profiler",
        pricing: { x402: { usdc: "0.10", payTo: "0x0000000000000000000000000000000000000001", network: "base" } },
        tags: ["wallet", "onchain", "base"],
        inputs: { type: "object", properties: { wallet: { type: "string" } }, required: ["wallet"] },
        outputs: { type: "object", properties: { digest: { type: "string" } } },
      },
    },
    {
      toolId: 2,
      creator: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
      metadataURI: "https://agentic.clawbots.org/manifests/token-info.json",
      accessGranted: true,
      manifest: {
        name: "token-info",
        description: "Read token metadata, price, and holder stats.",
        endpoint: "https://agentic.clawbots.org/api/token-info",
        pricing: { x402: { usdc: "0.05", payTo: "0x0000000000000000000000000000000000000001", network: "base" } },
        tags: ["token", "erc20", "base"],
      },
    },
  ],
};

const brief = createToolBrief(scan, {
  task: "Profile this wallet's history before selecting a paid Base tool",
  preferredTags: ["wallet", "onchain"],
  maxPriceUsdc: 0.25,
  requireInputSchema: true,
  requireOutputSchema: true,
});

console.log(formatToolBrief(brief));
const plan = createToolInvocationPlan(brief);
console.log("\n--- invocation plan ---\n");
console.log(formatToolInvocationPlan(plan));
console.log("\n--- input preflight ---\n");
const preflight = validateToolInvocationInput(plan, {
  wallet: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
});
console.log(formatToolInvocationInputReport(preflight));
console.log("\n--- redacted invocation receipt ---\n");
console.log(formatToolInvocationReceipt(createToolInvocationReceipt(plan, {
  wallet: "0xef2cc7d15d3421629f93ffa39727f14179f31c75",
}, preflight)));
