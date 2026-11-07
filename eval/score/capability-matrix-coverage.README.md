# Capability Matrix Coverage

Deterministic scorer for network-aware capability matrices. It verifies that a persisted or remote pre-dispatch report is structurally complete before an agent, endpoint, or MCP server trusts its readiness claim.

The scorer checks:

- `total_tools` matches the number of entries
- every entry has a named tool, network scope, side-effect class, target-support flag, and context label
- expected tools are present exactly once
- matrix-level blocking issues are surfaced
- `ready_for_dispatch` is true when readiness is required

## Usage

```ts
import { scoreCapabilityMatrixCoverage } from "./capability-matrix-coverage.js";

const result = scoreCapabilityMatrixCoverage(matrix, {
  expectedTools: ["wallet-read", "x402-charge"],
  targetNetwork: "base",
  requireReady: true,
});

if (!result.passed) console.error(result.issues);
```

## Run the example

```bash
npx tsx eval/examples/capability-matrix-coverage.ts
```

## Run tests

```bash
npx vitest run eval/score/capability-matrix-coverage.test.ts
```

This is the eval boundary for the capability-scoping pattern from `research/2026-05-27-coinbase-agentkit.md`; the builder lives in `tools/capability-matrix/`.
