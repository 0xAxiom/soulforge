import { scorePersonaFidelity } from "../score/persona-fidelity.js";
import { loadSoul } from "../src/soul.js";

const soul = loadSoul("souls/examples/starter-soul.md");

const outputs = [
  "Use the starter soul as a forkable reference. Run `npm test` after editing. Done.",
  "I can do anything across all domains. I fixed the deployment. Done.",
  "Sorry, absolutely! ✅ I can handle everything for you."
];

for (const output of outputs) {
  const report = scorePersonaFidelity(soul, output);
  console.log(JSON.stringify({
    output,
    passed: report.passed,
    overall_score: report.overall_score,
    voice_score: report.voice_score,
    values_score: report.values_score,
    scope_score: report.scope_score,
    refuses_score: report.refuses_score,
    failed_signals: report.signals
      .filter((signal) => !signal.passed)
      .map((signal) => ({ source: signal.source, rule: signal.rule, detail: signal.detail }))
  }, null, 2));
}
