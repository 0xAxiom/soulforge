# personal-ops

A personal operations agent that composes soulforge primitives into a full agent lifecycle: plan, discover tools, execute with checkpoints, evaluate, and remember.

## What it demonstrates

- **Full lifecycle composition**: RECEIVE -> RECALL -> DISCOVER -> PLAN -> EXECUTE -> EVALUATE -> REFLECT -> REPORT
- **Tiered memory**: short-term (active plan), recall (prior task patterns), long-term (preferences, receipts, learnings)
- **Workflow checkpointing**: deterministic multi-step execution via workflow-runner with resume support
- **Tool discovery**: ERC-8257 registry scanning to find available tools at runtime
- **Self-evaluation**: production-evaluator scoring after each run
- **Learning extraction**: structured insights stored for cross-session improvement

## Primitives used

| Primitive | Purpose |
| --- | --- |
| `tools/workflow-runner/` | Checkpointed multi-step execution |
| `memory/` | Short-term, long-term, recall, and reflection |
| `tools/registry-scanner/` | On-chain tool discovery (contract reference) |
| `tools/production-evaluator/` | Post-run quality scoring (contract reference) |
| `eval/` | Golden test cases |
| `observability/` | JSONL telemetry via memory events |

## Run

```bash
npx tsx endpoints/examples/personal-ops/src/demo.ts
```

## Verify

```bash
npm run test -- endpoints/examples/personal-ops
```

## Files

| File | Purpose |
| --- | --- |
| `src/contracts.ts` | Zod schemas for plans, tools, learnings, reports |
| `src/memory.ts` | OpsMemory — tiered memory manager |
| `src/tools.ts` | Planning, discovery, evaluation, learning extraction |
| `src/agent.ts` | PersonalOpsAgent — full lifecycle runner |
| `src/agent.test.ts` | Tests covering lifecycle, dry-run, validation, recall |
| `src/demo.ts` | Interactive demo |
| `.env.example` | Runtime configuration |

## Soul

See `souls/examples/personal-ops-soul.md` for the behavior specification.
