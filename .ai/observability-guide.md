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
  "jsonl_path": "~/.soulforge/obs/YYYY-MM-DD.jsonl",
  "replay_command": "npm run test -- endpoints/examples/base-research",
  "side_effects_before_receipt": false,
  "blocker_reason": null
}
```

Set `observability_status` to `"blocked"` and fill `blocker_reason` before implementation if the path moves money, writes externally, posts socially, or calls a live API without a durable receipt field and a replay command. Keep `side_effects_before_receipt` false: payment checks, tool dispatch, external writes, and live sends must happen only after the trace context and receipt sink are initialized.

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
