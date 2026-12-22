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
  "ambiguity_status": "resolved",
  "unresolved_inputs": [],
  "output_contract": "standalone agent implementation with typed request/response schemas, eval goldens, JSONL observability, env docs, and README usage",
  "side_effects": ["local file writes", "local test/eval/trace writes"],
  "validation_before_side_effects": true,
  "generator_used": false,
  "generator_primary_interface": false,
  "implementation_start_allowed": true,
  "verification_plan": ["npm run typecheck", "npm run test -- <changed-module>"],
  "completion_receipt_required": true,
  "completion_receipt": {
    "implementation_claim_allowed": false,
    "files_changed": [],
    "verification_results": [
      {"command": "npm run typecheck", "status": "passed", "evidence": "terminal receipt or test summary"}
    ],
    "failed_or_skipped_checks": [],
    "docs_updated": false,
    "eval_goldens_updated": false,
    "live_side_effects_executed": false,
    "receipt_paths": [],
    "blocker_reason": "not implemented yet"
  },
  "blocker_reason": null
}
```

Then:

1. Translate the instruction into primitives.
2. Read `.ai/task-routing.md` and fill its routing receipt.
3. Inspect neighboring examples and module READMEs.
4. Name the expected output contract, unresolved inputs, side effects, and validation-before-side-effect ordering in the orientation receipt.
5. Implement explicit files with typed contracts, evals, observability, and docs.
6. Use the generator only if a scaffold speeds up the starting structure.

Set `orientation_status` to `"blocked"`, `ambiguity_status` to `"unresolved"`, `implementation_start_allowed` to `false`, `validation_before_side_effects` to `false` when ordering is unresolved, `generator_primary_interface` to `false`, and fill `unresolved_inputs` plus `blocker_reason` before editing when any required read is missing, no neighboring example was inspected, the routing receipt is absent, the output contract is vague, required inputs are ambiguous, side effects are unnamed, validation/receipt persistence would happen after writes, network, spend, or social actions, or the request would be handled by the generator as the primary artifact. A scaffold can accelerate work, but it cannot replace orientation, routing, example inspection, module README review, or an explicit contract for the first side effect. After implementation, emit the `completion_receipt` shown above: every `verification_results` item must name the exact `command`, `status`, and concrete `evidence`; keep `implementation_claim_allowed` false until every verification command has a concrete pass result or named blocker, docs and eval-golden updates are accounted for, and any live side effect has a durable receipt path. If a check is skipped, failed, or unrun, list it in `failed_or_skipped_checks` and keep the claim blocked.

Optional accelerator:

```bash
npx soulforge new <agent-name> --template <template-name>
```

Generated agents are examples of the expected structure, not the primary product surface.

Do not add hidden orchestrators, provider-specific soul fields, untyped tool outputs, or live financial actions without caps and receipts.
