# tools/wallet-boundary

A small economic boundary for SoulForge tools. It requires callers to provide a typed wallet explicitly, normalizes and validates the requested network before execution, defaults to dry-run, and returns a receipt stating whether execution happened.

It does not sign transactions, load credentials, or provide spending authorization. Pair it with an application-specific wallet provider, caps, idempotency, and durable receipt storage.

## Example

```bash
npx tsx tools/wallet-boundary/examples/demo.ts
```

```ts
import { executeWithWallet } from "./tools/wallet-boundary/src/index.js";

const result = await executeWithWallet({
  wallet: {
    address: "0x...",
    network: "base",
    execute: async (request) => provider.send(request),
  },
  network: "8453",
  action: "transfer",
  input: { recipient: "0x...", amount: "1 USDC" },
  dryRun: true,
});
```

`dryRun` is true by default. Live execution requires `dryRun: false` and a wallet provider supplied by the caller.

## Contract

- Wallets are explicit typed inputs; no environment lookup occurs.
- Network aliases (`base`, `8453`, `eip155:8453`) are normalized before comparison.
- A mismatched wallet fails before the executor is called.
- Dry-run returns `executed: false` and never invokes the wallet.
- Live execution returns `executed: true`, the provider value, and a receipt.
