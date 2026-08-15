# Reference Patterns

Before applying a pattern, emit a pattern-readiness receipt in this exact shape so another agent can branch on missing safety pieces instead of inferring readiness from prose:

```json
{
  "pattern_ready_status": "ready",
  "pattern": "paid-x402-endpoint",
  "target_path": "endpoints/examples/<agent-name>/",
  "required_primitives": ["endpoint", "tool", "eval", "observability"],
  "side_effect_order": ["validate input", "verify payment", "execute tool", "persist receipt", "emit telemetry"],
  "dry_run_available": true,
  "caps_or_allowlists": ["network allowlist", "spend cap"],
  "receipt_fields": ["request_id", "payment_status", "tool_status", "trace_path"],
  "eval_goldens": ["happy path", "refusal or unpaid path"],
  "verification_commands": ["npm run test -- endpoints/examples/<agent-name>", "npm run eval"],
  "blocker_reason": null
}
```

Set `pattern_ready_status` to `"blocked"` and fill `blocker_reason` before implementation when the chosen pattern lacks typed inputs/outputs, refusal or unpaid goldens, replayable receipts, side-effect ordering, dry-run coverage for economic actions, or a focused verification command.

## Memory-backed agent

Use `memory/` for short-term state, SQLite long-term records, recall, and manual reflection. Store transcript summaries with provenance and trace ids. Block implementation claims until persistence backend, TTL/provenance policy, recall-quality claims, and replay commands are named.

## Paid x402 endpoint

Validate request first, verify x402/Base payment second, execute tool third, persist receipt fourth, emit observability last. Never run business logic before payment validation.

## Planner/executor split

Planner writes typed tasks. Executor performs bounded tool calls. Planner reviews output. Persist handoff records and score the full trace in eval.

## Economic action

Default to dry-run. Require live flag, network allowlist, spending cap, scoped wallet, idempotency key, receipt persistence, and telemetry.

## Generated agent

Generated agents own their local files. Do not import a SoulForge runtime. Copy primitives, adapt contracts, add tests and goldens.
