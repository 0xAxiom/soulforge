/**
 * Example: parallel code-review fan-out.
 *
 * Simulates the context-isolated-fanout-soul pattern: a parent dispatches
 * three independent specialist reviewers in parallel (security, test-coverage,
 * dependency-audit), each receiving only the minimal briefing it needs.
 * Results are assembled into a summary table.
 *
 * Run:
 *   tsx tools/fanout-runner/examples/code-review-fanout.ts
 */

import { runFanout, validateContextIsolation, type SpecialistTask } from "../src/index.js";

interface ReviewBriefing {
  repo_path: string;
  target_module: string;
  scope_note: string;
}

interface ReviewResult {
  findings: string[];
  severity: "ok" | "warn" | "critical";
}

// Simulated specialist functions — in production these would call real agents.
async function securityReview(b: ReviewBriefing): Promise<ReviewResult> {
  await new Promise((r) => setTimeout(r, 30)); // simulate latency
  return {
    findings: [`No hardcoded secrets found in ${b.target_module}.`],
    severity: "ok",
  };
}

async function testCoverageScanner(b: ReviewBriefing): Promise<ReviewResult> {
  await new Promise((r) => setTimeout(r, 20));
  return {
    findings: [`${b.target_module} has 82% branch coverage. Missing: error path at line 44.`],
    severity: "warn",
  };
}

async function dependencyAuditor(b: ReviewBriefing): Promise<ReviewResult> {
  await new Promise((r) => setTimeout(r, 25));
  return {
    findings: [`All dependencies up-to-date. ${b.scope_note}`],
    severity: "ok",
  };
}

const tasks: SpecialistTask<ReviewBriefing, ReviewResult>[] = [
  {
    name: "security-reviewer",
    briefing: {
      repo_path: "/src",
      target_module: "tools/fanout-runner",
      scope_note: "Focus: secrets, injection, SSRF.",
    },
    run: securityReview,
  },
  {
    name: "test-coverage-scanner",
    briefing: {
      repo_path: "/src",
      target_module: "tools/fanout-runner",
      scope_note: "Focus: branch coverage and error paths.",
    },
    run: testCoverageScanner,
  },
  {
    name: "dependency-auditor",
    briefing: {
      repo_path: "/src",
      target_module: "tools/fanout-runner",
      scope_note: "Focus: outdated or CVE-flagged packages.",
    },
    run: dependencyAuditor,
  },
];

const isolation = validateContextIsolation(tasks, { require_non_empty: true });
console.log(`\nContext isolation audit`);
console.log(`  checked: [${isolation.checked.join(", ")}]`);
console.log(`  passed: ${String(isolation.passed)}`);
if (!isolation.passed) {
  for (const issue of isolation.issues) console.log(`  • ${issue.specialist} ${issue.path}: ${issue.code}`);
  process.exit(1);
}

const fanout = await runFanout(tasks, { abort_on_error: true, enforce_context_isolation: true });

console.log(`\nFan-out dispatch plan`);
console.log(`  specialists: [${fanout.dispatched.join(", ")}]`);
console.log(`  dispatch: parallel`);
console.log(`  total_wall_time_ms: ${String(fanout.total_wall_time_ms)}`);
console.log(`  status: ${fanout.status}`);
console.log();

for (const name of fanout.dispatched) {
  const r = fanout.results[name];
  if (!r) continue;
  if (r.status === "ok") {
    console.log(`[${name}] (${String(r.wall_time_ms)}ms) severity=${r.result.severity}`);
    for (const f of r.result.findings) console.log(`  • ${f}`);
  } else {
    console.log(`[${name}] ERROR: ${r.error}`);
  }
}
