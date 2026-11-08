import { describe, expect, it } from "vitest";
import { parseSoulSignature, validateSignaturePayload } from "./index.js";

const soul = `# Signature

**Inputs**

| Field | Type | Constraint | Description |
| --- | --- | --- | --- |
| \`text\` | \`string\` | 1–10 characters | Text to classify. |
| \`labels\` | \`string[]\` | 2–4 unique items | Valid labels. |

**Outputs**

| Field | Type | Constraint | Description |
| --- | --- | --- | --- |
| \`label\` | \`string \\| null\` | member of labels | Selected label. |
| \`confidence\` | \`"high" \| "low"\` | required | Confidence. |
`;

describe("soul-signature", () => {
  it("parses input and output contracts from a soul signature table", () => {
    const signature = parseSoulSignature(soul);
    expect(signature.inputs.map((field) => field.name)).toEqual(["text", "labels"]);
    expect(signature.inputs[1]?.type).toBe("string[]");
    expect(signature.outputs[0]?.type).toBe("string | null");
    expect(signature.signature_id).toMatch(/^[a-f0-9]{64}$/);
  });

  it("validates exact payload keys and primitive types", () => {
    const signature = parseSoulSignature(soul);
    expect(validateSignaturePayload(signature, "input", { text: "hello", labels: ["a", "b"] })).toEqual({ valid: true, issues: [] });
    expect(validateSignaturePayload(signature, "input", { text: 42, labels: ["a"], extra: true })).toMatchObject({
      valid: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "unexpected_field", field: "extra" }),
        expect.objectContaining({ code: "invalid_type", field: "text" }),
      ]),
    });
  });

  it("fails closed when the signature has no complete sections", () => {
    expect(() => parseSoulSignature("# Signature\n\nNo contract.")).toThrow(/inputs and outputs/i);
  });
});
