# Examples Index

Working examples:

- `endpoints/examples/url-inspector/`: minimal x402 endpoint demo.
- `endpoints/examples/url-inspector-with-memory/`: memory-backed URL inspector.
- `endpoints/examples/x402-gated-agent/`: paid brief endpoint with x402 verification, idempotency replay, payer rate limits, and safe receipts.
- `endpoints/examples/soulforge-mcp-server/`: stdio MCP server example with soul/tool/eval-scorer resources and receipt replay checks.
- `endpoints/examples/personal-ops/`: full-lifecycle personal assistant with planning, discovery, execution, evaluation, and memory.
- `endpoints/examples/a2a-wallet-analyst/`: A2A-facing wallet analysis endpoint with structured contracts and safety boundaries.
- `endpoints/examples/social-channel-ingress/`: external social-event ingress with webhook/dispatch boundaries.
- `tools/bankr/examples/dry-run-swap.ts`: Bankr dry-run receipt demo.
- `tools/registry-scanner/examples/static-brief.ts`: manifest scan, access check, and pre-invocation plan briefing.
- `tools/execution-filter/examples/filter-demo.ts`: compiled soul pre/post execution checks around tool calls.
- `tools/fanout-runner/examples/code-review-fanout.ts`: independent specialist fan-out with briefing hygiene checks.
- `tools/workflow-runner/examples/text-pipeline.ts`: checkpointed multi-step workflow execution.
- `memory/examples/reflect-session.ts`: reflection pipeline demo.

Use this list as the first candidate pool before copying a scaffold. If the chosen example does not already cover the requested endpoint/tool/memory/eval/observability shape, keep `example_selection_status` blocked until the receipt names the missing capabilities, adaptation plan, and focused verification command.

Optional scaffold templates:

- `research-agent`: research workflow.
- `x402-paid-agent`: paid endpoint workflow.
- `memory-agent`: memory-first workflow.
- `planner-agent`: planner/executor workflow.
- `trading-agent`: dry-run economic workflow.
- `watchdog-agent`: checkpointed monitor workflow.

Templates are executable structure examples. Use them when they speed up implementation, but natural-language task routing and primitive contracts remain the main workflow.

Before copying or extending an example, emit an example-selection receipt in this exact shape so the next agent can tell whether the chosen example is verified enough to reuse:

```json
{
  "example_selection_status": "ready",
  "requested_capabilities": ["memory", "x402-paid", "Base-native"],
  "candidate_examples_checked": ["endpoints/examples/url-inspector-with-memory", "tools/bankr/examples/dry-run-swap.ts"],
  "selected_example": "endpoints/examples/url-inspector-with-memory",
  "selected_example_path_exists": true,
  "documented_paths_checked": ["endpoints/examples/url-inspector-with-memory", "tools/bankr/examples/dry-run-swap.ts"],
  "reuse_reason": "closest existing endpoint with memory lifecycle and replayable tests",
  "coverage_evidence": {
    "readme_or_usage_doc": "endpoints/examples/url-inspector-with-memory/README.md",
    "test_or_smoke_command": "npm run test -- endpoints/examples/url-inspector-with-memory",
    "env_or_config_doc": "endpoints/examples/url-inspector-with-memory/README.md",
    "observability_or_receipt_path": "endpoints/examples/url-inspector-with-memory/README.md receipt section"
  },
  "missing_capabilities": ["x402 payment gate"],
  "adaptation_plan": ["add x402 receipt boundary", "add unpaid/refusal golden", "add env docs for Base RPC"],
  "verification_command": "npm run test -- endpoints/examples/url-inspector-with-memory",
  "example_ready_to_copy": true,
  "blocker_reason": null
}
```

Set `example_selection_status` to `"blocked"`, `selected_example_path_exists` to `false` when the selected path is absent, `example_ready_to_copy` to `false`, and fill `blocker_reason` before copying when no candidate example was inspected, any path in `documented_paths_checked` is stale or missing, the selected example lacks README/env/test/eval/observability coverage in `coverage_evidence`, the verification command is unknown or failing, or `missing_capabilities` would require live money/social/write behavior without a dry-run receipt first. If no existing example fits, keep the receipt blocked until `.ai/task-routing.md` explains why a new example is safer than extending the nearest one.

When adding an example, include README, env docs, tests, evals, observability, and reproduction commands.
