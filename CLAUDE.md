# SoulForge — Claude Instructions

You're in SoulForge, a repository of production-grade primitives for building AI agents on Base. It's not a framework — there's nothing to import. You build agents by composing the primitives in this repo.

## How to orient

1. Read `README.md` for the full picture
2. Read `docs/ARCHITECTURE.md` for how the pieces connect
3. Read `.ai/repo-map.json` for a machine-readable map of every module
4. Read `.ai/task-routing.md` for which primitive to reach for based on the task

## What's here

| Primitive | What it does | Where |
| --- | --- | --- |
| **Souls** | Markdown behavior specs — who the agent is, what it does, what it refuses | `souls/` |
| **Tools** | Typed tool adapters with receipts and guardrails | `tools/` |
| **Endpoints** | x402-paid HTTP endpoint contracts and templates | `endpoints/` |
| **Memory** | Local-first memory: KV store, SQLite, recall, reflection | `memory/` |
| **Eval** | JSONL traces, golden test cases, scoring, replay | `eval/` |
| **Observability** | Cost ledger, latency histograms, error grouping | `observability/` |
| **Tool Registry** | ERC-8257 on-chain tool registration, scanning, and access checks | `tools/tool-registry/` |

## Building an agent

When someone asks you to build an agent, produce this file structure:

```
my-agent/
  soul.md              # Behavior, scope, refusal policy
  src/contracts.ts     # Zod input/output schemas
  src/tools.ts         # Tool wiring
  src/memory.ts        # Memory lifecycle
  src/endpoint.ts      # Request handler
  src/observability.ts # JSONL trace sink
  src/eval.ts          # Local replay runner
  eval/goldens/        # Test cases including refusal cases
  .env.example         # Runtime config with safe defaults
```

Each module in this repo has a README with usage examples. Read the README for every primitive you use.

## Key concepts

**Souls are markdown, not code.** They define the agent's identity, capabilities, and boundaries in human-readable format. The schema at `souls/schema/soul.schema.json` validates structure.

**Tools are dry-run first.** Every tool adapter should support a dry-run mode that logs what it would do without side effects. See `tools/bankr/` for the pattern.

**Endpoints use x402 for payments.** Agents can charge per-call via x402 (HTTP 402 + USDC on Base). See `endpoints/` for the contract schema and template.

**ERC-8257 makes tools discoverable on-chain.** Register tools on the OpenSea Tool Registry (`0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` on Base) so other agents can find and pay for them. See `tools/tool-registry/` for scanning, validation, and registration calldata generation.

**Eval is non-negotiable.** Every agent should have golden test cases. The eval harness replays JSONL traces and scores outputs. See `eval/`.

**Observability is built in.** Agents that move money must emit receipts. All agents should emit cost and latency telemetry. See `observability/`.

## On-chain integration

SoulForge agents are Base-native. Key contracts:

| Standard | Purpose | Address (Base) |
| --- | --- | --- |
| ERC-8257 | Tool Registry — register and discover agent tools | `0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` |
| ERC-8004 | Agent Identity — on-chain agent registration | Same registry family |
| ERC-6551 | Token Bound Accounts — wallets owned by NFTs | Canonical CREATE2 |
| x402 | HTTP-native payments — USDC per API call | Built into endpoint contracts |

Use `tools/tool-registry/` to interact with ERC-8257. Use `endpoints/` contracts for x402 payment flows.

## Conventions

- **TypeScript** for runnable code, **Markdown** for souls and docs
- **npm** as package manager (no pnpm/yarn)
- **Node >= 20**
- **MIT license**
- Provider-agnostic — souls don't encode OpenAI/Anthropic/local model assumptions

## Rules

- No half-finished modules. Ship it end-to-end or write a README explaining the direction.
- No speculative abstractions. Three concrete examples before extracting a shared utility.
- Update docs in the same commit as code. Module README, then root README if user-visible.
- Validate that examples actually run. A broken example is worse than none.
- No `.env` files with real credentials. No placeholder keys that look real.
- No `node_modules`, `.next`, or `dist` in commits.
- New top-level folders require updates to `README.md`, `docs/ARCHITECTURE.md`, and `.ai/repo-map.json`.

## Scope

SoulForge builds agents. If someone asks for a mobile app, static website, or non-agent project, explain that this repo is agent-only and suggest starting a separate project.
