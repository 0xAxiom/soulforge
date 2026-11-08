import { createHash } from "node:crypto";

export type SignatureSection = "input" | "output";
export interface SoulSignatureField {
  readonly name: string;
  readonly type: string;
  readonly constraint?: string;
  readonly description?: string;
}
export interface SoulSignature {
  readonly inputs: readonly SoulSignatureField[];
  readonly outputs: readonly SoulSignatureField[];
  readonly signature_id: string;
}
export type SignatureIssueCode = "missing_field" | "unexpected_field" | "invalid_type" | "invalid_literal";
export interface SignatureIssue {
  readonly code: SignatureIssueCode;
  readonly field: string;
  readonly message: string;
}
export interface SignatureValidation {
  readonly valid: boolean;
  readonly issues: readonly SignatureIssue[];
}

/** Parse the explicit Inputs/Outputs markdown tables under a soul's # Signature section. */
export function parseSoulSignature(markdown: string): SoulSignature {
  const section = markdown.match(/^# Signature\s*([\s\S]*?)(?=^#\s|(?![\s\S]))/im)?.[1] ?? "";
  const inputs = parseTable(section, "inputs");
  const outputs = parseTable(section, "outputs");
  if (inputs.length === 0 || outputs.length === 0) {
    throw new Error("Soul signature must declare complete Inputs and Outputs tables");
  }
  const payload = { inputs, outputs };
  return { ...payload, signature_id: hash(JSON.stringify(payload)) };
}

export function validateSignaturePayload(
  signature: SoulSignature,
  section: SignatureSection,
  payload: Record<string, unknown>
): SignatureValidation {
  const fields = section === "input" ? signature.inputs : signature.outputs;
  const expected = new Map(fields.map((field) => [field.name, field]));
  const issues: SignatureIssue[] = [];
  for (const field of fields) {
    if (!(field.name in payload)) {
      issues.push({ code: "missing_field", field: field.name, message: `Missing ${section} field ${field.name}` });
      continue;
    }
    const value = payload[field.name];
    if (!matchesType(value, field.type)) {
      issues.push({ code: "invalid_type", field: field.name, message: `${field.name} must match ${field.type}` });
    }
  }
  for (const name of Object.keys(payload)) {
    if (!expected.has(name)) issues.push({ code: "unexpected_field", field: name, message: `Unexpected ${section} field ${name}` });
  }
  return { valid: issues.length === 0, issues };
}

function parseTable(section: string, heading: string): SoulSignatureField[] {
  const block = section.match(new RegExp(`\\*\\*${heading}\\*\\*[\\s\\S]*?(?=\\n\\*\\*(?:Inputs|Outputs)\\*\\*|$)`, "i"))?.[0] ?? "";
  const rows = block.split(/\r?\n/).filter((line) => line.trim().startsWith("|") && !/^\s*\|?\s*-{2,}/.test(line));
  return rows.slice(1).flatMap((row) => {
    const cells = row.split(/(?<!\\)\|/).slice(1, -1).map((cell) => clean(cell));
    const [name, type, constraint, description] = cells;
    if (!name || !type) return [];
    return [{ name: name.replace(/^`|`$/g, ""), type: type.replace(/^`|`$/g, ""), ...(constraint ? { constraint } : {}), ...(description ? { description } : {}) }];
  });
}

function clean(value: string): string {
  return value.trim().replace(/\\([|`])/g, "$1");
}

function matchesType(value: unknown, type: string): boolean {
  const alternatives = type.split("|").map((part) => part.trim());
  if (alternatives.includes("null") && value === null) return true;
  if (alternatives.includes("string") && typeof value === "string") return true;
  if (alternatives.includes("number") && typeof value === "number" && Number.isFinite(value)) return true;
  if (alternatives.includes("boolean") && typeof value === "boolean") return true;
  if (alternatives.includes("string[]") && Array.isArray(value) && value.every((item) => typeof item === "string")) return true;
  if (alternatives.includes("number[]") && Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item))) return true;
  const literals = alternatives.filter((part) => /^".*"$/.test(part)).map((part) => part.slice(1, -1));
  return literals.length > 0 && typeof value === "string" && literals.includes(value);
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
