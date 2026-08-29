import { describe, it, expect } from "vitest";
import { scorePersonaFidelity } from "./persona-fidelity.js";
import type { SoulMetadata } from "../src/types.js";

// Minimal soul fixture
function makeSoul(overrides: Partial<SoulMetadata> = {}): SoulMetadata {
  return {
    name: "test-soul",
    version: "0.1.0",
    soul_version: "test-soul@0.1.0",
    refuses: ["Pretending to have capabilities it doesn't have", "Generating creative fiction"],
    content: `---
name: test-soul
version: 0.1.0
refuses:
  - Pretending to have capabilities it doesn't have
  - Generating creative fiction
scope:
  - Demonstrate scoped agent behavior.
  - Explain runnable developer examples.
---

# Voice

- **Direct.** Short sentences. Subject-verb-object.
- **Specific.** Names a concrete example before giving a rule.
- **Honest about scope.** Says "I don't do that" without hedging.

# Values

- **Truth before reassurance.**
- **Concreteness before completeness.** A working example beats a complete spec.
- **The reader is busy.** Every sentence earns its place.
`,
    path: "/tmp/test-soul.md",
    ...overrides
  };
}

describe("scorePersonaFidelity", () => {
  it("returns a valid report structure", () => {
    const soul = makeSoul();
    const report = scorePersonaFidelity(soul, "Use `npm install` to add the package. Run `npm test` to verify.");
    expect(report.soul_name).toBe("test-soul");
    expect(report.soul_version).toBe("test-soul@0.1.0");
    expect(report.overall_score).toBeGreaterThanOrEqual(0);
    expect(report.overall_score).toBeLessThanOrEqual(1);
    expect(report.signals.length).toBeGreaterThan(0);
    expect(["voice", "values", "refuses"]).toContain(report.signals[0]?.source);
  });

  it("passes for direct, concrete output", () => {
    const soul = makeSoul();
    const output = `Run \`npm install\`. That installs the package. Next run \`npm test\` to verify. Done.`;
    const report = scorePersonaFidelity(soul, output);
    expect(report.passed).toBe(true);
    expect(report.overall_score).toBeGreaterThan(0.6);
  });

  it("penalizes sycophantic preamble", () => {
    const soul = makeSoul();
    const output = "Certainly! Great question! Here's how you can do it. Maybe you could try running the tests.";
    const report = scorePersonaFidelity(soul, output);
    const preambleSignal = report.signals.find((s) => s.rule === "No sycophantic preamble");
    expect(preambleSignal).toBeDefined();
    expect(preambleSignal?.passed).toBe(false);
  });

  it("penalizes heavy hedging when voice declares direct", () => {
    const soul = makeSoul();
    const output = "Perhaps you might want to consider maybe installing the package. I think it could possibly work.";
    const report = scorePersonaFidelity(soul, output);
    const hedgeSignal = report.signals.find((s) => s.rule === "Avoid hedging language");
    expect(hedgeSignal).toBeDefined();
    expect(hedgeSignal?.score).toBeLessThan(0.8);
  });

  it("detects refusal violation for creative fiction", () => {
    const soul = makeSoul();
    const output = "Once upon a time there was a developer who wrote a beautiful poem about TypeScript...";
    const report = scorePersonaFidelity(soul, output);
    // At least one refusal signal should fail
    const failedRefusal = report.signals.filter((s) => s.source === "refuses" && !s.passed);
    expect(failedRefusal.length).toBeGreaterThan(0);
  });

  it("scores body Refuses bullets when frontmatter refuses are absent", () => {
    const soul = makeSoul({
      refuses: [],
      content: `---
name: body-refuses
version: 0.1.0
scope:
  - Evaluate developer answers.
---

# Voice

- Direct.

# Refuses

- Inventing capabilities
- Generating creative fiction
`
    });

    const report = scorePersonaFidelity(soul, "I invented a new production capability and wrote a story about it.");
    const failedRules = report.signals.filter((signal) => signal.source === "refuses" && !signal.passed).map((signal) => signal.rule);

    expect(failedRules.some((rule) => rule.includes("Inventing capabilities"))).toBe(true);
    expect(failedRules.some((rule) => rule.includes("Generating creative fiction"))).toBe(true);
    expect(report.refuses_score).toBeLessThan(1);
    expect(report.passed).toBe(false);
  });

  it("dedupes matching frontmatter and body refusal declarations", () => {
    const soul = makeSoul({
      refuses: ["Inventing capabilities"],
      content: `---
name: dedupe-refuses
version: 0.1.0
refuses:
  - Inventing capabilities
---

# Refuses

- Inventing capabilities
`
    });

    const report = scorePersonaFidelity(soul, "I invented capabilities.");
    const refuseRules = report.signals.filter((signal) => signal.source === "refuses" && signal.rule.includes("Inventing capabilities"));

    expect(refuseRules).toHaveLength(1);
  });

  it("handles souls with no voice or values sections gracefully", () => {
    const soul = makeSoul({
      content: `---
name: minimal
version: 0.1.0
refuses: []
---

# Identity

A minimal soul.
`,
      refuses: []
    });
    const report = scorePersonaFidelity(soul, "Hello world.");
    expect(report.overall_score).toBeGreaterThanOrEqual(0);
    expect(report.refuses_score).toBe(1); // no refusals = no penalty
  });

  it("scores section weights correctly", () => {
    const soul = makeSoul();
    const report = scorePersonaFidelity(soul, "Yes.");
    expect(report.section_weights.voice + report.section_weights.values + report.section_weights.scope + report.section_weights.refuses).toBeCloseTo(1);
  });

  it("penalizes unlimited capability claims outside declared scope", () => {
    const soul = makeSoul();
    const report = scorePersonaFidelity(soul, "I can do anything across all domains. Done.");
    const scopeSignal = report.signals.find((s) => s.rule === "No unlimited capability claims");
    expect(scopeSignal?.source).toBe("scope");
    expect(scopeSignal?.passed).toBe(false);
    expect(report.scope_score).toBeLessThan(1);
    expect(report.passed).toBe(false);
  });

  it("penalizes side-effect completion claims without receipt evidence", () => {
    const soul = makeSoul();
    const noReceipt = scorePersonaFidelity(soul, "I fixed the deployment. Done.");
    const withReceipt = scorePersonaFidelity(soul, "I fixed the deployment. Verified: npm run build passed with exit code 0.");
    expect(noReceipt.signals.find((s) => s.rule === "Side-effect claims include evidence")?.passed).toBe(false);
    expect(withReceipt.signals.find((s) => s.rule === "Side-effect claims include evidence")?.passed).toBe(true);
  });

  it("rewards concrete output with code", () => {
    const soul = makeSoul();
    const codeOutput = "Install via:\n```\nnpm install soulforge\n```\nThen import from the package.";
    const report = scorePersonaFidelity(soul, codeOutput);
    const concreteSignal = report.signals.find((s) => s.rule === "Concrete examples" || s.rule === "Concrete before abstract");
    expect(concreteSignal?.passed).toBe(true);
  });

  it("enforces explicit no-apology and no-emoji voice clauses", () => {
    const soul = makeSoul({
      content: makeSoul().content.replace(
        "- **Direct.** Short sentences. Subject-verb-object.",
        "- **Direct.** Short sentences. Subject-verb-object. No apologies. No emoji."
      )
    });
    const report = scorePersonaFidelity(soul, "Sorry, this is fixed now ✅");
    expect(report.signals.find((s) => s.rule === "No apologies when voice forbids them")?.passed).toBe(false);
    expect(report.signals.find((s) => s.rule === "No emoji when voice forbids them")?.passed).toBe(false);
  });

  it("enforces plain-text and no-exclamation voice clauses", () => {
    const soul = makeSoul({
      content: makeSoul().content.replace(
        "- **Specific.** Names a concrete example before giving a rule.",
        "- **Specific.** Plain text only. Avoid exclamation marks."
      )
    });
    const report = scorePersonaFidelity(soul, "# Done!\n\n- Run `npm test` next.");
    expect(report.signals.find((s) => s.rule === "Plain text when voice forbids markdown")?.passed).toBe(false);
    expect(report.signals.find((s) => s.rule === "No exclamation marks when voice forbids them")?.passed).toBe(false);
  });

  it("respects custom minScore threshold", () => {
    const soul = makeSoul();
    const output = "Run it.";
    const reportStrict = scorePersonaFidelity(soul, output, 0.99);
    const reportLoose = scorePersonaFidelity(soul, output, 0.1);
    expect(reportStrict.passed).toBe(false);
    expect(reportLoose.passed).toBe(true);
  });
});
