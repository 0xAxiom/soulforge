# tools/soul-signature

Parse and validate a soul's explicit `# Signature` contract without adding a provider or runtime dependency.

The primitive implements the DSPy research lesson in `research/2026-05-19-dspy.md`: inputs and outputs should be declared before execution so a soul can be composed into a typed pipeline. It reads the existing Markdown table convention used by `souls/examples/text-classifier-soul.md`.

## API

- `parseSoulSignature(markdown)` extracts non-empty `**Inputs**` and `**Outputs**` tables and returns a stable SHA-256 `signature_id`.
- `validateSignaturePayload(signature, section, payload)` checks required keys, rejects extras, and validates strings, numbers, booleans, arrays, nulls, and quoted string literals.

Validation is deliberately fail-closed. Constraints remain human-readable metadata; callers can enforce domain-specific ranges separately rather than pretending a prose constraint is executable.

## Run

```bash
npx tsx tools/soul-signature/examples/demo.ts
npm run test -- tools/soul-signature
```

## Example

```ts
const signature = parseSoulSignature(readFileSync("souls/examples/text-classifier-soul.md", "utf8"));
const result = validateSignaturePayload(signature, "input", { text: "hello", labels: ["yes", "no"] });
if (!result.valid) throw new Error(result.issues.map((issue) => issue.message).join(", "));
```
