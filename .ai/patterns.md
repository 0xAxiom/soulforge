# Reference Patterns

Before applying a pattern, emit a pattern-readiness receipt in this exact shape so another agent can branch on missing safety pieces instead of inferring readiness from prose:

```json
{
  "pattern_ready_status": "ready",
  "pattern": "paid-x402-endpoint",
  "target_path": "endpoints/examples/<agent-name>/",
  "required_primitives": ["endpoint", "tool", "eval", "observability"],
  "output_contract": "typed response object with request_id, status, and receipt_path",
  "side_effect_order": ["validate input", "initialize trace sink", "verify payment", "execute tool", "persist final receipt", "flush telemetry before response"],
  "validation_before_side_effects": true,
  "trace_sink_before_external_side_effects": true,
  "live_side_effects": [],
  "side_effects_before_receipt": false,
  "receipt_persistence_before_success_claim": true,
  "response_before_receipt_flush_allowed": false,
  "side_effect_claim_allowed": true,
  "dry_run_available": true,
  "caps_or_allowlists": ["network allowlist", "spend cap"],
  "receipt_fields": ["request_id", "trace_id", "payment_status", "tool_status", "trace_path", "receipt_flushed"],
  "receipt_redaction": {
    "raw_prompt_or_secret_fields_allowed": false,
    "forbidden_fields": ["raw_prompt", "raw_untrusted_context", "authorization", "api_key", "payment_header", "private_key", "secret_env"],
    "allowed_payload_shapes": ["hash", "stable enum", "bucket", "error code", "relative path"]
  },
  "eval_goldens": ["happy path", "refusal or unpaid path"],
  "verification_commands": ["npm run test -- endpoints/examples/<agent-name>", "npm run eval"],
  "blocker_reason": null
}
```

Set `pattern_ready_status` to `"blocked"` and fill `blocker_reason` before implementation when the chosen pattern lacks typed inputs/outputs, refusal or unpaid goldens, replayable receipts, an explicit output contract, validation before side effects, dry-run coverage for economic actions, receipt redaction that forbids raw prompts/secrets/untrusted context, or a focused verification command. If any live money, write, social, or external API side effect would occur before validation, trace-sink initialization, and receipt persistence are named, keep `validation_before_side_effects` false, keep `trace_sink_before_external_side_effects` false, keep `side_effects_before_receipt` true, keep `receipt_persistence_before_success_claim` false, keep `side_effect_claim_allowed` false, list the side effects in `live_side_effects`, and block. Responses must not return before final receipts and telemetry flushes complete; set `response_before_receipt_flush_allowed` to false unless the caller can prove the final receipt has already been persisted and flushed. If the pattern would persist raw prompts, raw untrusted context, authorization headers, API keys, payment headers, private keys, or secret environment values, keep `receipt_redaction.raw_prompt_or_secret_fields_allowed` false and block until those fields are replaced by hashes, stable enums, buckets, error codes, or relative paths.

## Memory-backed agent

Use `memory/` for short-term state, SQLite long-term records, recall, and manual reflection. Store transcript summaries with provenance and trace ids. Block implementation claims until persistence backend, TTL/provenance policy, recall-quality claims, and replay commands are named.

## Paid x402 endpoint

Validate request first, initialize a trace/receipt sink second, verify x402/Base payment third, execute tool fourth, persist and flush the final receipt before returning. Never run business logic before validation or payment checks, and never send the response while receipt/telemetry writes are still pending.

## Planner/executor split

Planner writes typed tasks. Executor performs bounded tool calls. Planner reviews output. Persist handoff records and score the full trace in eval.

## Economic action

Default to dry-run. Require live flag, network allowlist, spending cap, scoped wallet, idempotency key, receipt persistence, and telemetry.

## Generated agent

Generated agents own their local files. Do not import a SoulForge runtime. Copy primitives, adapt contracts, add tests and goldens.
