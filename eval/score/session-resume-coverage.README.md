# Session resume coverage

`scoreSessionResumeCoverage()` checks the receipt produced by `buildSessionResumeContext()` before resumed context is handed to a model. It verifies lineage IDs, positive context budgets, rendered-size bounds, content evidence, and explicit budget-pressure issues.

It is receipt-only and side-effect free. Use it in evals to catch resume paths that silently drop all transcript/state content or exceed the declared context budget.

```bash
npx tsx eval/examples/session-resume-coverage.ts
npm run test -- eval/score/session-resume-coverage.test.ts
```

The scorer fails closed for malformed artifacts and supports required lineage IDs through `requiredSessionIds`.
