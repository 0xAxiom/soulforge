import { describe, expect, it } from "vitest";
import { parseProceduralMemoryDocument, renderProceduralMemoryPrompt } from "./procedural.js";

const SKILL_DOC = `# Paid Endpoint Recovery

## Problem
When a paid endpoint crashes after payment verification but before receipt persistence, operators need a replayable recovery procedure.

## Steps
1. Read the payment receipt from the x402 verifier.
2. Check whether a job receipt already exists for the idempotency key.
3. Re-run only the unpaid side effect when no receipt exists.

## Pitfalls
- Do not charge again during recovery.
- Do not infer success from a 200 without a receipt.

## Verification
- npm run test -- endpoints
- Inspect the receipt JSONL for the idempotency key.
`;

describe("procedural memory documents", () => {
  it("parses a skill-shaped markdown document into structured procedural memory", () => {
    const report = parseProceduralMemoryDocument(SKILL_DOC, {
      sourceUri: "skills/paid-endpoint-recovery/SKILL.md",
      tags: ["endpoint", "recovery"]
    });

    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.document).toMatchObject({
      id: "paid-endpoint-recovery",
      title: "Paid Endpoint Recovery",
      source_uri: "skills/paid-endpoint-recovery/SKILL.md",
      tags: ["endpoint", "recovery"],
      steps: [
        "Read the payment receipt from the x402 verifier.",
        "Check whether a job receipt already exists for the idempotency key.",
        "Re-run only the unpaid side effect when no receipt exists."
      ],
      verification: ["npm run test -- endpoints", "Inspect the receipt JSONL for the idempotency key."]
    });
    expect(report.document?.summary).toContain("First step: Read the payment receipt");
  });

  it("fails closed when procedure or verification sections are missing", () => {
    const report = parseProceduralMemoryDocument(`# Loose Note\n\n## Problem\nSomething went wrong.`);

    expect(report.ok).toBe(false);
    expect(report.document).toBeUndefined();
    expect(report.issues.map((issue) => issue.code)).toEqual(["missing_steps", "missing_verification"]);
  });

  it("supports common section aliases from operator-written skill notes", () => {
    const report = parseProceduralMemoryDocument(`# Deploy Hygiene\n\n## Context\nDeploys need receipts.\n\n## Workflow\n- Build locally.\n- Verify the deployment URL.\n\n## Tests\n- npm run build\n`);

    expect(report.ok).toBe(true);
    expect(report.document?.problem).toBe("Deploys need receipts.");
    expect(report.document?.steps).toEqual(["Build locally.", "Verify the deployment URL."]);
    expect(report.document?.verification).toEqual(["npm run build"]);
  });

  it("renders a deterministic prompt block for injection", () => {
    const report = parseProceduralMemoryDocument(SKILL_DOC, { id: "custom-id" });
    if (report.document === undefined) {
      throw new Error("Expected parsed document");
    }

    const prompt = renderProceduralMemoryPrompt(report.document);

    expect(prompt).toContain('<procedural_memory id="custom-id">');
    expect(prompt).toContain("1. Read the payment receipt from the x402 verifier.");
    expect(prompt).toContain("- Do not charge again during recovery.");
    expect(prompt).toContain("- npm run test -- endpoints");
  });
});
