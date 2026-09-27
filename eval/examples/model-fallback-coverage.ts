import { scoreModelFallbackCoverage } from "../score/model-fallback-coverage.js";

const report = scoreModelFallbackCoverage([
  {
    trace_id: "trace-provider-timeout",
    kind: "model_fallback",
    source_model: "primary-large",
    target_model: "backup-small",
    reason: "primary provider timeout after retry budget",
    receipt_id: "fallback-2026-09-27-001",
    recovered: true
  },
  {
    trace_id: "trace-provider-timeout",
    kind: "generation",
    model: "backup-small",
    ok: true
  }
], {
  expectedRoutes: [{ source: "primary-large", target: "backup-small", minEvents: 1 }]
});

console.log(JSON.stringify(report, null, 2));
