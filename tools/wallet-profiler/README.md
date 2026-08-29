# tools/wallet-profiler

Reads onchain history for a wallet address and returns an agent-digestible profile: native balance, transaction count, activity tier, recent transactions, and an optional token balance list.

Supports **Base**, **Base Sepolia**, and **Ethereum mainnet**. Uses public JSON-RPC endpoints and the Blockscout REST API — no API key required.

All operations are read-only. No private key, no signing, no side effects.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `profileWallet` | address, network, options | `WalletProfile` or error | None (read-only RPC + Blockscout) | Deterministic given same chain state |

## API

```ts
import { profileWallet } from "./tools/wallet-profiler/src/index.js";

const result = await profileWallet({
  address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
  network: "base",                  // "base" | "base-sepolia" | "ethereum"
  includeTokenBalances: false,      // fetch ERC-20 token list via Blockscout
  includeRecentTx: true,            // fetch recent transactions via Blockscout
  recentTxLimit: 5,                 // max 25
  timeoutMs: 10_000
});

if (result.ok && result.profile) {
  console.log(result.profile.agentDigest);
  // "0xd8dA…045 is a EOA on this network. Balance: 0.001234 ETH. Transactions: 412 (power user)."
}
```

## Output shape

```ts
interface WalletProfile {
  address: string;
  network: "base" | "base-sepolia" | "ethereum";
  nativeBalance: string;          // e.g. "0.001234"
  nativeSymbol: string;           // "ETH"
  nativeBalanceWei: string;       // exact wei as decimal string
  transactionCount: number;
  activityTier: "inactive" | "light" | "active" | "power";
  isContract: boolean;
  firstSeenBlock: number | null;
  lastSeenBlock: number | null;
  tokenBalances: TokenBalance[];
  recentTransactions: RecentTransaction[];
  flowSummary: WalletFlowSummary; // direction, top counterparties, compact flow digest
  recencySummary: WalletRecencySummary; // freshness tier from sampled tx timestamps
  behaviorSummary: WalletBehaviorSummary; // behavior tags, confidence, planner notes
  authoritySummary: WalletAuthoritySummary; // signing/outbound readiness, caveats
  riskFlags: string[];            // thin_history, partial_profile, contract_account, etc.
  agentDigest: string;            // compact planner/evaluator prompt input
  summary: string;                // legacy one-sentence human summary
  fetchedAt: string;              // ISO timestamp
  errors: string[];               // partial-failure list; ok=true even with errors
}
```

### Agent digest + risk flags + flow/behavior summaries

Every successful profile includes `agentDigest`, a compact line intended for downstream agents, `flowSummary`, a deterministic summary of sampled transaction direction and top counterparties, `recencySummary`, a freshness classifier from sampled transaction timestamps, `behaviorSummary`, a deterministic classifier for planner-facing wallet use, `authoritySummary`, a deterministic signing/outbound-readiness boundary, and `riskFlags`, a deterministic list of caveats. Current flags include:

- `no_transaction_history`
- `thin_history`
- `contract_account`
- `partial_profile`
- `recent_inbound_only`
- `recent_outbound_only`
- `many_token_positions`

For tests or offline pipelines, use the pure helpers directly:

```ts
import { assessWalletAuthority, buildWalletAgentDigest, classifyWalletBehavior, inferWalletRiskFlags, summarizeWalletFlow, summarizeWalletRecency } from "./tools/wallet-profiler/src/index.js";
```

`flowSummary.direction` is one of `inbound_only`, `outbound_only`, `mixed`, or `none`; `topCounterparties` ranks sampled counterparties by interaction count and value so planner agents can distinguish an exchange-like wallet from a wallet with one recurring peer.

`recencySummary.tier` is one of `fresh`, `recent`, `stale`, or `unknown`. It reports newest/oldest sampled timestamps, newest age in whole days, and malformed timestamp counts so planners can avoid treating old Blockscout samples as current authority evidence.

`behaviorSummary` turns balance, flow, token-count, and risk signals into planner-safe tags and notes. `primaryUseCase` is one of `cold_wallet`, `active_eoa`, `contract_account`, `collector`, `flow_sink`, `flow_sender`, or `unknown`; `confidence` stays `low` for partial or unfunded profiles so downstream agents do not over-trust thin samples.

`authoritySummary` keeps action readiness separate from behavior classification. It reports `status` (`eoa_possible`, `contract_control_required`, `unknown_unfunded`, or `needs_verification`), `canLikelySign`, `outboundReady`, caveats, and a digest that downstream agents can quote before planning paid or signing workflows.

### Activity tiers

| Tier | Transaction count |
| --- | --- |
| `inactive` | 0 |
| `light` | 1–9 |
| `active` | 10–99 |
| `power` | 100+ |

### Token balances (optional)

Fetched from Blockscout `?module=account&action=tokenlist`. Returns up to 20 tokens. Each entry: `{ symbol, name, contractAddress, balance, decimals }`.

### Recent transactions (optional)

Fetched from Blockscout `?module=account&action=txlist`. Each entry: `{ hash, blockNumber, timestamp, from, to, valueEth, isInbound }`.

## Error handling

`profileWallet` never throws. On partial failure (e.g. Blockscout rate-limited but RPC succeeded), it still returns `ok: true` with non-empty `errors[]`. On complete failure it returns `ok: false` with `error` set.

## Demo

```sh
tsx tools/wallet-profiler/examples/demo.ts
```

## Relationship to other primitives

- **`tools/bankr/`** — Bankr-backed price/portfolio queries. Use bankr when you need USD pricing or swap simulation; use wallet-profiler for raw onchain state without provider coupling.
- **`observability/`** — Wrap `profileWallet` calls with `LatencyRecorder` and `ErrorRecorder` for production traces.
- **`eval/`** — Use `recentTransactions` and `activityTier` as golden inputs for agents that reason about wallet behavior.
