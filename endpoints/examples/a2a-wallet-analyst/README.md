# a2a-wallet-analyst

A minimal A2A-compatible agent endpoint. Send any message containing a Base wallet address and get back a structured `WalletProfile` artifact.

Canonical example for SoulForge's `a2a-endpoint` template and the A2A protocol helpers in `endpoints/src/a2a.ts`.

## What it does

| Route | Auth | Purpose |
|---|---|---|
| `GET /.well-known/agent.json` | free | A2A Agent Card — machine-readable capability declaration |
| `GET /api/manifest` | free | SoulForge manifest — discovery for x402 Bazaar and similar |
| `POST /api/a2a` | free | A2A `message/send` handler — returns a `WalletProfile` artifact |

The wallet profiler reads ETH balance and transaction count from Base mainnet via a public JSON-RPC endpoint. No API key required.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Discover the agent:

```bash
curl http://localhost:3000/.well-known/agent.json
curl http://localhost:3000/api/manifest
```

Profile a wallet:

```bash
curl -X POST http://localhost:3000/api/a2a \
  -H 'content-type: application/json' \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "message/send",
    "params": {
      "message": {
        "messageId": "msg-001",
        "role": "user",
        "parts": [{ "kind": "text", "text": "Profile 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" }]
      }
    }
  }'
```

Response shape:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "id": "<taskId>",
    "contextId": "<contextId>",
    "status": { "state": "completed" },
    "artifacts": [
      {
        "artifactId": "...",
        "name": "result",
        "parts": [
          {
            "kind": "data",
            "data": {
              "address": "0xd8da...",
              "network": "base",
              "balanceEth": "0.001234",
              "txCount": 412,
              "activityTier": "power",
              "summary": "0xd8da… on base. Balance: 0.001234 ETH. Transactions: 412 (power).",
              "queriedAt": "2026-06-03T14:00:00.000Z"
            }
          }
        ]
      }
    ]
  }
}
```

## Deploy

```bash
vercel deploy --prod
```

Set `AGENT_BASE_URL` to your deployment URL in the Vercel project env so the Agent Card returns the correct `url` field.

## Contract

| Concern | Behavior |
|---|---|
| Input | Any text message containing a `0x…` address (40 hex chars) |
| Output | `WalletProfile` data artifact: balance, txCount, activityTier, summary |
| Payment | None (free endpoint — extend with `x402-next` to add payment) |
| Side effects | Live Base mainnet RPC call per request |
| Observability | Wrap handler with SoulForge JSONL sink for cost + latency events |
| Failure modes | Address not found in text → `failed` task with guidance; RPC timeout → `failed` task |

## A2A design decisions

**Agent Card is derived, not hand-written.** `src/manifest.ts` is the single source of truth. `agentCardFromManifest()` builds the card automatically — routes become skills, auth becomes security schemes. To add a new skill, add a route to the manifest; the card updates automatically.

**Address extraction is text-first.** A2A messages carry free-form text. Rather than requiring a structured `data` part with a specific field name, the handler extracts any valid `0x…` address from the text. This makes the endpoint callable from any A2A client (including LLM-driven agents that compose natural-language messages) without schema negotiation.

**contextId threads sessions.** Pass a stable `contextId` across related tasks to group them in observability traces. The endpoint reflects the value back in the task response.

## How this fits the SoulForge primitives

```
src/manifest.ts          ← EndpointManifestContract (source of truth)
    │
    ├─ agentCardFromManifest()  ← A2A AgentCard (/.well-known/agent.json)
    │
    └─ /api/a2a route handler
           │
           ├─ parseA2ARequest()    ← validates JSON-RPC envelope
           ├─ extractAddress()     ← text → 0x address
           ├─ profileWallet()      ← Base RPC → WalletProfile
           ├─ createA2ATask()      ← WalletProfile → A2A artifact
           └─ a2aRpcSuccess()      ← wrap in JSON-RPC response
```

The canonical versions of `agentCardFromManifest`, `parseA2ARequest`, `createA2ATask`, and friends live in [`endpoints/src/a2a.ts`](../../src/a2a.ts). `src/a2a.ts` here is a self-contained inline copy for this standalone Next.js app.
