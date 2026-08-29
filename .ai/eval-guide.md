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
  "criteria_kinds": ["persona_fidelity", "tool_call_accuracy", "refusal_boundary"],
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
- Keep `live_side_effects_allowed` false for replay. If a scenario needs live verification, make it a separate smoke command outside eval and report it separately.

Repo commands:

```bash
npm run eval -- run --soul souls/examples/starter-soul.md
npm run eval -- diff --a souls/examples/starter-soul.md --b souls/examples/starter-soul.md
```
