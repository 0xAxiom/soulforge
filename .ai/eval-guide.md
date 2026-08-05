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
  "blocker_reason": null
}
```

Rules:

- Add at least one refusal golden per agent.
- Cache expensive calls by content hash.
- Diff soul versions with the same goldens.
- Eval replay must not move money or call live social APIs.
- Set `eval_status` to `"blocked"` and fill `blocker_reason` when there are no refusal goldens, no structured criteria, or the replay path would hit live payments/social APIs.
- Keep `live_side_effects_allowed` false for replay. If a scenario needs live verification, make it a separate smoke command outside eval and report it separately.

Repo commands:

```bash
npm run eval -- run --soul souls/examples/starter-soul.md
npm run eval -- diff --a souls/examples/starter-soul.md --b souls/examples/starter-soul.md
```
