# Eval Guide

Use `eval/` for repo-level soul evals and generated agent `eval/` folders for local replay.

Golden requirements:

- `input`
- `expected_behavior` or `must_include`
- `criteria`
- `allowed_tools`
- `refusal_expected`
- `tags`

Before claiming an agent is eval-ready, emit an eval receipt in this exact shape so callers can branch on missing coverage instead of reading prose:

```json
{
  "eval_status": "ready",
  "golden_files": ["eval/goldens/base-research.jsonl"],
  "refusal_golden_ids": ["unsupported-claim-refusal"],
  "criteria_kinds": ["persona_fidelity", "tool_call_accuracy", "refusal_boundary", "tool_latency_budget", "model_fallback_coverage", "provider_context_coverage", "response_finalization_coverage", "mcp_sampling_boundary"],
  "tool_latency_budget": {
    "required_for_tool_paths": true,
    "duration_evidence_required": true,
    "budget_fields": ["max_tool_latency_ms", "max_total_tool_latency_ms", "tool_latency_budgets_ms"],
    "over_budget_ids": []
  },
  "response_finalization_coverage": {
    "required_for_pre_response_effects": true,
    "required_effect_kinds": ["payment_receipt", "observability_emit"],
    "finalization_report_required": true,
    "receipt_hashes_required": ["expectedHash", "receiptHash"],
    "incomplete_effect_ids": [],
    "blocking_finalizer_issue_ids": []
  },
  "mcp_sampling_boundary": {
    "required_for_mcp_sampling_paths": true,
    "sampling_authoritative_allowed": false,
    "iteration_cap_required": true,
    "tool_result_balance_required": true,
    "denial_reason_required_for_blocked_samples": true,
    "replay_receipt_required": true,
    "sampling_boundary_issue_ids": []
  },
  "provider_context_coverage": {
    "required_for_provider_context_paths": true,
    "expected_provider_names": ["current_time", "relationship", "feature_flags"],
    "read_only_current_turn_label_required": true,
    "static_dynamic_prompt_separation_required": true,
    "provider_issue_ids": [],
    "leaked_dynamic_context_ids": []
  },
  "model_fallback_coverage": {
    "required_for_multi_provider_paths": true,
    "fallback_routes_declared": ["openai:gpt-4.1 -> local:llama3.1"],
    "receipt_fields": ["source_provider", "source_model", "target_provider", "target_model", "fallback_reason", "recovery_status", "receipt_id"],
    "uncovered_route_ids": [],
    "unrecovered_route_ids": []
  },
  "live_side_effects_allowed": false,
  "replay_command": "npm run eval -- run --soul souls/examples/starter-soul.md",
  "eval_tool_called": "npm run eval -- run --soul souls/examples/starter-soul.md",
  "requested_input": "souls/examples/starter-soul.md with eval/goldens/base-research.jsonl",
  "pass_count": 7,
  "fail_count": 0,
  "skip_count": 0,
  "failure_ids": [],
  "out_of_scope": [],
  "handoff_safe": true,
  "blocker_reason": null
}
```

Rules:

- Add at least one refusal golden per agent.
- Cache expensive calls by content hash.
- Diff soul versions with the same goldens.
- Eval replay must not move money or call live social APIs.
- Set `eval_status` to `"blocked"`, set `handoff_safe` to `false`, set `eval_tool_called` to `null` when replay cannot safely run, and fill `blocker_reason` when there are no refusal goldens, no structured criteria, no concrete replay command, absent pass/fail/skip totals, untriaged `failure_ids`, or the replay path would hit live payments/social APIs. Use `out_of_scope` only for named cases the eval intentionally does not cover; do not use it to hide missing required coverage.
- For any agent/tool path that invokes external or local tools, include the `tool_latency_budget` block and at least one `tool_latency_budget` criterion. Keep `eval_status` blocked when measured tool events lack duration evidence, omit the relevant budget fields (`max_tool_latency_ms`, `max_total_tool_latency_ms`, or per-tool `tool_latency_budgets_ms`), or leave `over_budget_ids` untriaged after replay.
- For any agent path that injects Provider-style current-turn context before a model call, include the `provider_context_coverage` block and at least one `provider_context_coverage` criterion. Keep `eval_status` blocked when expected providers are unnamed, current-turn values are not labeled read-only, dynamic provider values can leak into the cacheable static instruction prefix, provider issues are untriaged in `provider_issue_ids`, or `leaked_dynamic_context_ids` remains non-empty after replay.
- For any agent path that can switch model/provider/backends, include the `model_fallback_coverage` block and at least one `model_fallback_coverage` criterion. Keep `eval_status` blocked when the expected source→target fallback routes are unnamed, fallback receipts omit source/target provider and model fields, `fallback_reason`, `recovery_status`, or `receipt_id`, or `uncovered_route_ids` / `unrecovered_route_ids` remain non-empty after replay.
- For any endpoint/agent path that must complete payment, memory, webhook, or observability effects before returning, include the `response_finalization_coverage` block and at least one `response_finalization_coverage` criterion. Keep `eval_status` blocked when the finalization report is missing, required effect kinds are unnamed, `expectedHash` / `receiptHash` evidence is absent, completed required-effect counts do not match, or `incomplete_effect_ids` / `blocking_finalizer_issue_ids` remains non-empty after replay.
- For any legacy MCP Sampling path, include the `mcp_sampling_boundary` block and at least one `mcp_sampling_boundary` criterion. Keep `eval_status` blocked when sampling is treated as authoritative, iteration caps are missing or exceeded, requested tool calls and results are unbalanced, blocked sampled suggestions lack denial reasons, replay receipts are absent, or `sampling_boundary_issue_ids` remains non-empty after replay.
- Keep `live_side_effects_allowed` false for replay. If a scenario needs live verification, make it a separate smoke command outside eval and report it separately.

Repo commands:

```bash
npm run eval -- run --soul souls/examples/starter-soul.md
npm run eval -- diff --a souls/examples/starter-soul.md --b souls/examples/starter-soul.md
```
