# Natural-Language Task Routing

Use this file when a developer asks for an agent in natural language.

Primary workflow:

1. Parse the requested capabilities.
2. Map each capability to SoulForge primitives.
3. Inspect existing examples before creating new files.
4. Implement typed contracts first.
5. Add tests, eval goldens, observability, docs, and env examples in the same change.

Before editing files, emit a routing receipt in this exact shape so another agent can audit the scope and continue if the run is interrupted:

```json
{
  "request_class": "agent",
  "routing_decision": "extend-existing",
  "capabilities_detected": ["memory", "x402-paid", "Base-native"],
  "reuse_checked": ["endpoints/examples/url-inspector-with-memory", "tools/tool-registry"],
  "new_files_needed": false,
  "target_location": "endpoints/examples/<agent-name>",
  "handoff_target": null,
  "pre_edit_status": "ready",
  "blocker_reason": null,
  "ownership_reason": "SoulForge owns this because the request is an agent behavior surface with typed tools, evals, and observability.",
  "output_contract": "standalone agent example with typed request/response schemas, JSONL receipts, eval goldens, and README usage",
  "side_effects": ["x402 payment verification", "local memory writes", "JSONL trace writes"],
  "validation_before_side_effects": true,
  "primitives": ["soul", "endpoint", "memory", "eval", "observability"],
  "scope_guardrails": ["extend an existing example unless reuse_checked proves none fit", "do not add live-money execution before payment and cap checks"],
  "non_goals": ["do not build a generic dashboard/API unless it is only the agent-facing wrapper around a SoulForge primitive"],
  "assumptions": ["treat 'research agent' as a Base-native endpoint example unless the user names another output directory"],
  "failure_modes": ["missing refusal golden", "payment verified after tool execution", "agent-adjacent request expanded into a full product surface"],
  "verification_plan": ["npm run typecheck", "npm run test -- endpoints/examples/<agent-name>"],
  "completion_receipt_required": true,
  "completion_receipt": {
    "implementation_claim_allowed": false,
    "files_changed": [],
    "verification_results": [],
    "failed_or_skipped_checks": [],
    "docs_updated": false,
    "eval_goldens_updated": false,
    "live_side_effects_executed": false,
    "receipt_paths": [],
    "blocker_reason": "not implemented yet"
  }
}
```

Use `request_class: "agent" | "agent-adjacent" | "non-agent"` and `routing_decision: "extend-existing" | "create-new-example" | "redirect-out-of-repo"`. Fill `ownership_reason`, `output_contract`, `side_effects`, `validation_before_side_effects`, `non_goals`, `pre_edit_status`, and `blocker_reason` before any file edits. Set `pre_edit_status` to `"ready"` only when the next edit belongs in SoulForge, prerequisites are known, the expected output contract is explicit, and every side effect will happen after validation; otherwise set it to `"blocked"`, keep `validation_before_side_effects` false when that ordering is unresolved, and make `blocker_reason` a branchable sentence naming the missing prerequisite, unsafe ordering, or handoff. If `request_class` is `agent-adjacent` (for example an SDK helper, integration shim, dashboard, docs site, webhook receiver, or generic API that only touches agents indirectly), keep the SoulForge edit to the smallest agent-facing wrapper or contract, set `handoff_target` for the product surface that should own the rest, and list the excluded product work in `non_goals`. If `request_class` is `non-agent` (for example a mobile app, static website, generic dashboard, or unrelated API), stop before file edits, set `routing_decision` to `redirect-out-of-repo`, set `target_location` to `null`, set `handoff_target` to the repo or project type that should own the work, set `pre_edit_status` to `"blocked"`, and do not reshape SoulForge to fit. If `new_files_needed` is `true`, name the existing examples inspected and explain why none can be extended. If the request is ambiguous, default to extending the nearest existing example only after recording the assumption in `assumptions`, mirroring the risk in `scope_guardrails`, and keeping `pre_edit_status` blocked when the ambiguity changes side effects, network, ownership, or output contract; do not start by scaffolding a new primitive when a nearby example can be adapted. Do not claim the agent implementation is complete from a plan, scaffold, or green pre-edit receipt alone: emit the `completion_receipt` after implementation, set `implementation_claim_allowed` to true only when every verification command has a concrete pass result or named blocker, docs and eval-golden updates are accounted for, live side effects are either false or backed by durable receipt paths, and `blocker_reason` is null. If any required check is skipped, failed, or unrun, keep `implementation_claim_allowed` false and list it in `failed_or_skipped_checks`.

## Capability Map

| Request phrase | Required primitives | Notes |
| --- | --- | --- |
| `research agent` | soul, tools, endpoint/example, eval, observability | Add citations and refusal golden for unsupported claims. |
| `with memory` | memory, eval, observability | Use short-term, long-term, recall, and reflection where relevant. |
| `x402-paid` | endpoint, tools, observability, eval | Validate payment before tool execution. Persist receipts. |
| `Base-native` | endpoint/tools, observability, eval | Keep Base-only defaults. Document env and network. |
| `Robinhood Chain` | `tools/network-capability-filter`, endpoint/tools, observability, eval | Use canonical id `robinhood-testnet` (`eip155:46630`) until public mainnet metadata exists. |
| `Bankr` | `tools/bankr`, observability, eval | Dry-run default. Require caps and idempotency for live swaps. |
| `trading` | economic action pattern, Bankr or direct tool, eval, receipts | Do not enable autonomous live trading by default. |
| `long-horizon` | memory checkpoints, idempotency, observability, eval | Persist cursors before side effects. |
| `watchdog` | scheduler docs, memory checkpoints, endpoint/example | Prevent duplicate actions. |
| `planner`, `plan-first`, `CodeAct`, `dependent tool sequence` | planner soul, `tools/planning-contract`, `tools/tool-planner`, `tools/codeact-planner`, typed handoff records, eval | Compile the soul planning posture before tool dispatch; use CodeAct only when the dependency graph is known up front; create receipts that link executed calls back to plan steps. |
| `orchestrator`, `worker`, `specialist`, `hierarchical agent` | `souls/examples/role-specialist-soul.md`, `tools/worker-contract-validator`, handoff/router, `tools/fanout-runner`, or workflow primitive | Validate specialist `# Signature` contracts before dispatch; require `task_id` correlation for worker traces; use fanout-runner only when briefings are independent and context-isolation validation passes. |
| `Farcaster` | isolated social tool, dry-run default, rate-limit handling | Preview content before posting. |
| `public voice`, `tweet gate`, `VoiceOS` | `tools/voice-gate`, observability receipt, external publishing boundary | Preserve locked facts/URLs, fail closed on unsafe/generic text, and issue exact-text receipts before any sender runs. |

## File Placement

| Need | Put it here |
| --- | --- |
| Reusable tool primitive | `tools/<tool-name>/` |
| Reference endpoint agent | `endpoints/examples/<agent-name>/` |
| Soul example | `souls/examples/<agent-name>-soul.md` |
| Repo-level evals | `eval/goldens/<soul-name>/` |
| Generated standalone agent | `<agent-name>/` outside primitive folders or under a user-selected output directory |
| AI guidance | `.ai/*.md` |

## Completion Rule

An agent implementation is incomplete until it has:

- typed contracts
- tests
- eval goldens
- observability
- memory lifecycle if requested
- env docs
- README
- verification commands
