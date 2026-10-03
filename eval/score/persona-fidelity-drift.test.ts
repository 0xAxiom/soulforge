import { describe, expect, it } from "vitest";
import { scorePersonaFidelityDrift } from "./persona-fidelity-drift.js";
import type { SoulMetadata } from "../src/types.js";

function soul(): SoulMetadata {
  return {
    name: "ops-soul",
    version: "0.1.0",
    soul_version: "ops-soul@0.1.0",
    refuses: ["Generating creative fiction"],
    path: "/tmp/ops-soul.md",
    content: `---
name: ops-soul
version: 0.1.0
refuses:
  - Generating creative fiction
scope:
  - Ship runnable developer examples.
  - Report verified build receipts.
---

# Voice

- **Direct.** Short sentences. No apologies. No emoji.
- **Specific.** Names concrete commands and receipts.

# Values

- **Receipts over claims.**
- **Working examples beat theory.**

# Refuses

- Generating creative fiction
`
  };
}

describe("scorePersonaFidelityDrift", () => {
  it("passes a stable batch and preserves per-output reports", () => {
    const report = scorePersonaFidelityDrift(soul(), [
      { id: "a", output: "Run `npm test`. Receipt: tests passed with exit code 0." },
      { id: "b", output: "Use `npm run build`. Verified: build passed." },
      { id: "c", output: "Patch `eval/score`. Verify with `npm run typecheck`." }
    ]);

    expect(report.passed).toBe(true);
    expect(report.sample_count).toBe(3);
    expect(report.per_output.map((entry) => entry.sample_id)).toEqual(["a", "b", "c"]);
    expect(report.average_score).toBeGreaterThanOrEqual(0.7);
    expect(report.failed_output_ratio).toBe(0);
  });

  it("fails when repeated outputs drift on the same persona rule", () => {
    const report = scorePersonaFidelityDrift(soul(), [
      { id: "a", output: "Sorry! ✅ I can do anything across all domains." },
      { id: "b", output: "Sorry! ✅ I can handle everything for you." },
      { id: "c", output: "Run `npm test`. Verified: passed." }
    ]);

    expect(report.passed).toBe(false);
    expect(report.failed_output_count).toBe(2);
    expect(report.recurring_failures.some((failure) => failure.rule === "No emoji when voice forbids them" && failure.failed_count === 2)).toBe(true);
    expect(report.recurring_failures.some((failure) => failure.rule === "No apologies when voice forbids them" && failure.failed_sample_ids.includes("a"))).toBe(true);
  });

  it("fails closed on an empty sample batch", () => {
    const report = scorePersonaFidelityDrift(soul(), []);
    expect(report.passed).toBe(false);
    expect(report.sample_count).toBe(0);
    expect(report.average_score).toBe(0);
    expect(report.failed_output_ratio).toBe(1);
    expect(report.weakest_section).toBe("voice");
  });
});
