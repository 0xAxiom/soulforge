# SoulForge AI Overview

Read order for coding agents:

1. `README.md`
2. `CLAUDE.md`
3. `docs/ARCHITECTURE.md`
4. `.ai/repo-map.json`
5. `.ai/task-routing.md`
6. The nearest module `README.md`

SoulForge is not a runtime. It is a repo of copyable primitives and runnable reference patterns for agents.

Primary rule: agents should be easy to create, hard to create incorrectly.

Primary interface: a developer gives a natural-language instruction to an AI coding agent inside this repo.

When building a new agent, emit this orientation receipt before implementation so another agent can see whether the repo was actually inspected rather than scaffolded from memory:

```json
{
  "orientation_status": "ready",
  "request_summary": "Base-native research agent with memory and x402 payments",
  "required_reads": ["README.md", "CLAUDE.md", "docs/ARCHITECTURE.md", ".ai/repo-map.json", ".ai/task-routing.md"],
  "module_reads": ["memory/README.md", "endpoints/README.md", "eval/README.md", "observability/README.md"],
  "routing_receipt_path": ".ai/task-routing.md",
  "nearest_examples_checked": ["endpoints/examples/personal-ops", "endpoints/examples/a2a-wallet-analyst"],
  "generator_used": false,
  "implementation_start_allowed": true,
  "blocker_reason": null
}
```

Then:

1. Translate the instruction into primitives.
2. Read `.ai/task-routing.md` and fill its routing receipt.
3. Inspect neighboring examples and module READMEs.
4. Implement explicit files with typed contracts, evals, observability, and docs.
5. Use the generator only if a scaffold speeds up the starting structure.

Set `orientation_status` to `"blocked"`, `implementation_start_allowed` to `false`, and fill `blocker_reason` before editing when any required read is missing, no neighboring example was inspected, the routing receipt is absent, or the request would be handled by the generator as the primary artifact. A scaffold can accelerate work, but it cannot replace orientation, routing, example inspection, or module README review.

Optional accelerator:

```bash
npx soulforge new <agent-name> --template <template-name>
```

Generated agents are examples of the expected structure, not the primary product surface.

Do not add hidden orchestrators, provider-specific soul fields, untyped tool outputs, or live financial actions without caps and receipts.
