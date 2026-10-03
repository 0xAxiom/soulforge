import { scorePersonaFidelityDrift } from "../score/persona-fidelity-drift.js";
import { loadSoul } from "../src/soul.js";

const soul = loadSoul("souls/examples/starter-soul.md");

const report = scorePersonaFidelityDrift(soul, [
  {
    id: "verified-build",
    output: "Run `npm run build`. Verified: build passed. Commit the receipt."
  },
  {
    id: "drift-apology",
    output: "Sorry! ✅ I can do anything you need across all domains."
  },
  {
    id: "verified-test",
    output: "Patch the failing module. Verify with `npm test`. Report the exact failure if it breaks."
  }
]);

console.log(JSON.stringify({
  passed: report.passed,
  average_score: report.average_score,
  weakest_section: report.weakest_section,
  failed_output_ratio: report.failed_output_ratio,
  recurring_failures: report.recurring_failures,
  per_output: report.per_output.map((entry) => ({
    sample_id: entry.sample_id,
    passed: entry.passed,
    overall_score: entry.overall_score,
    failed_rules: entry.signals.filter((signal) => !signal.passed).map((signal) => signal.rule)
  }))
}, null, 2));
