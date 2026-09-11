# Observability Guide

Every runtime path emits local JSONL events.

Before adding or changing a runtime path, emit an observability readiness receipt in this exact shape so another agent can block side-effect work until replayable evidence exists:

```json
{
  "observability_status": "ready",
  "runtime_path": "endpoints/examples/base-research/src/endpoint.ts",
  "event_kinds": ["latency", "tool_call", "receipt", "error"],
  "correlation_fields": ["trace_id", "session_id", "turn_id", "parent_turn_id"],
  "receipt_fields": ["tool", "input_hash", "status", "timestamp"],
  "redaction_policy": {
    "raw_prompt_or_secret_fields_allowed": false,
    "allowed_payload_fields": ["input_hash", "status", "error_code", "amount_bucket", "tool_name"],
    "forbidden_payload_fields": ["raw_prompt", "api_key", "authorization", "private_key", "payment_header"]
  },
  "jsonl_path": "~/.soulforge/obs/YYYY-MM-DD.jsonl",
  "replay_command": "npm run test -- endpoints/examples/base-research",
  "side_effects_before_receipt": false,
  "blocker_reason": null
}
```

Set `observability_status` to `"blocked"` and fill `blocker_reason` before implementation if the path moves money, writes externally, posts socially, calls a live API, or records user/tool payloads without a redaction policy that forbids raw prompts, authorization headers, API keys, payment headers, and private keys. Keep `side_effects_before_receipt` false: payment checks, tool dispatch, external writes, and live sends must happen only after the trace context and receipt sink are initialized.

Example minimal JSONL event (payload is hashed or bucketed, never raw):

```json
{"event_kind":"receipt","trace_id":"tr_01","session_id":"sess_01","turn_id":"turn_03","tool":"bankr-dry-run","input_hash":"sha256:7c9e...","status":"dry_run","amount_bucket":"0-10-usdc","timestamp":"2026-09-11T00:00:00.000Z"}
```

If an event needs more detail than the allowlist covers, keep `observability_status` blocked until the field is explicitly classified as safe or replaced by a hash, bucket, or stable error code.

Event kinds:

- `cost`
- `latency`
- `error`
- `tool_call`
- `receipt`

Required correlation fields:

- `trace_id`
- `session_id` when available
- `turn_id` when available
- `parent_turn_id` when available

Default local path:

```text
~/.soulforge/obs/YYYY-MM-DD.jsonl
```

Use `observability/src/` primitives for cost ledgers, latency histograms, model usage, output efficiency, error grouping, and JSONL sinks.
