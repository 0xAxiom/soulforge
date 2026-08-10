# Memory Guide

Memory has four layers:

- Short-term: in-process Map KV.
- Long-term: SQLite records with tags and TTL.
- Recall: SQLite deterministic local hash embeddings.
- Reflect: manual transcript summarization into long-term and recall.

Rules:

- Keep local-first operation.
- Preserve provenance fields.
- Include `trace_id`, `session_id`, `turn_id`, and `parent_turn_id` when available.
- Treat local hash recall as deterministic replay infrastructure, not high-quality semantic retrieval.
- Validate tags.
- Add failure-state tests for persistence changes.

Before editing memory code or claiming a memory behavior is ready, emit a memory-readiness receipt in this exact shape so another agent can fail closed instead of inferring safety from prose:

```json
{
  "memory_ready_status": "ready",
  "target_path": "memory/src/long-term.ts",
  "memory_layers_touched": ["long-term", "recall"],
  "provenance_fields": ["trace_id", "session_id", "turn_id", "parent_turn_id", "source", "created_at"],
  "persistence_backend": "sqlite",
  "ttl_policy": "explicit per record; no implicit forever writes",
  "write_side_effects_allowed": false,
  "recall_quality_claim_allowed": false,
  "migration_needed": false,
  "mock_test_command": "npm run test -- memory",
  "replay_command": "npx tsx memory/examples/session-resume.ts",
  "blocker_reason": null
}
```

Set `memory_ready_status` to `"blocked"`, keep `write_side_effects_allowed` false, keep `recall_quality_claim_allowed` false, and fill `blocker_reason` before implementation when provenance fields are missing, TTL behavior is implicit, the persistence backend is ambiguous, a schema migration is needed but untested, or the requested change implies semantic-recall quality that the deterministic hash retriever cannot prove. Only set `write_side_effects_allowed` true after tests cover persistence success, failed writes, replay/resume behavior, and receipt fields for every write path.
