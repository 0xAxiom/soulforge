import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type ContractFieldDirection = "input" | "output";
export type ContractIssueSeverity = "error" | "warning";

export interface ContractField {
  readonly name: string;
  readonly type: string;
  readonly direction: ContractFieldDirection;
  readonly required: boolean | null;
  readonly description: string;
}

export interface WorkerContractIssue {
  readonly severity: ContractIssueSeverity;
  readonly code: string;
  readonly message: string;
}

export interface WorkerContract {
  readonly soul_name: string | null;
  readonly soul_version: string | null;
  readonly source_path: string;
  readonly inputs: readonly ContractField[];
  readonly outputs: readonly ContractField[];
  readonly worker_tags: readonly string[];
  readonly dispatch_ready: boolean;
  readonly issues: readonly WorkerContractIssue[];
}

export interface WorkerPayloadIssue {
  readonly code: "missing_required_input" | "unknown_input" | "type_mismatch" | "invalid_payload";
  readonly path: string;
  readonly message: string;
}

export interface WorkerPayloadValidationReport {
  readonly passed: boolean;
  readonly issues: readonly WorkerPayloadIssue[];
  readonly accepted_inputs: readonly string[];
  readonly missing_inputs: readonly string[];
  readonly unknown_inputs: readonly string[];
}

export type WorkerContractResult =
  | { readonly ok: true; readonly contract: WorkerContract }
  | { readonly ok: false; readonly error: string };

interface ValidationOptions {
  readonly requireTaskId?: boolean;
  readonly requireWorkerTag?: boolean;
}

export interface ValidateWorkerContractOptions extends ValidationOptions {
  readonly soulPath: string;
}

export function validateWorkerContract(options: ValidateWorkerContractOptions): WorkerContractResult {
  const absolutePath = resolve(options.soulPath);
  let raw: string;
  try {
    raw = readFileSync(absolutePath, "utf8");
  } catch (err) {
    return { ok: false, error: `Cannot read soul file at ${absolutePath}: ${String(err)}` };
  }

  return { ok: true, contract: inspectWorkerContract(raw, absolutePath, options) };
}

export function inspectWorkerContract(raw: string, sourcePath = "<memory>", options: ValidationOptions = {}): WorkerContract {
  const frontmatter = safeFrontmatter(raw);
  const soulName = readString(frontmatter, "name");
  const soulVersion = readString(frontmatter, "version");
  const tags = readStringList(frontmatter, "tags");
  const issues: WorkerContractIssue[] = [];

  if (soulName === null) {
    issues.push(issue("error", "missing_name", "Soul frontmatter must declare name."));
  }
  if (soulVersion === null) {
    issues.push(issue("error", "missing_version", "Soul frontmatter must declare version."));
  }
  if (options.requireWorkerTag === true && !tags.some((tag) => ["worker", "specialist", "hierarchical"].includes(tag))) {
    issues.push(issue("error", "missing_worker_tag", "Worker contracts should be tagged worker, specialist, or hierarchical."));
  }

  const signature = extractSection(raw, "Signature");
  if (signature.trim().length === 0) {
    issues.push(issue("error", "missing_signature", "Worker soul must include a # Signature section."));
  }

  const inputs = parseContractFields(signature, "input", issues);
  const outputs = parseContractFields(signature, "output", issues);

  if (inputs.length === 0) {
    issues.push(issue("error", "missing_inputs", "Signature must declare at least one input field."));
  }
  if (outputs.length === 0) {
    issues.push(issue("error", "missing_outputs", "Signature must declare at least one output field."));
  }

  const shouldRequireTaskId = options.requireTaskId ?? tags.some((tag) => ["worker", "hierarchical"].includes(tag));
  if (shouldRequireTaskId) {
    const hasInputTaskId = inputs.some((field) => field.name === "task_id" && field.required !== false);
    const hasOutputTaskId = outputs.some((field) => field.name === "task_id");
    if (!hasInputTaskId) {
      issues.push(issue("error", "missing_task_id_input", "Dispatchable worker souls must require task_id as an input for correlation."));
    }
    if (!hasOutputTaskId) {
      issues.push(issue("warning", "missing_task_id_output", "Dispatchable worker souls should echo task_id in outputs for observability correlation."));
    }
  }

  const duplicateInputs = duplicateNames(inputs);
  for (const name of duplicateInputs) {
    issues.push(issue("error", "duplicate_input", `Input field '${name}' is declared more than once.`));
  }
  const duplicateOutputs = duplicateNames(outputs);
  for (const name of duplicateOutputs) {
    issues.push(issue("error", "duplicate_output", `Output field '${name}' is declared more than once.`));
  }

  const dispatchReady = !issues.some((entry) => entry.severity === "error");

  return {
    soul_name: soulName,
    soul_version: soulVersion,
    source_path: sourcePath,
    inputs,
    outputs,
    worker_tags: tags.filter((tag) => ["worker", "specialist", "hierarchical", "multi-agent"].includes(tag)),
    dispatch_ready: dispatchReady,
    issues,
  };
}

export function formatWorkerContract(contract: WorkerContract): string {
  const name = contract.soul_name ?? "<unnamed>";
  const version = contract.soul_version ?? "<unversioned>";
  const lines = [`${name}@${version} dispatch_ready=${String(contract.dispatch_ready)}`];
  lines.push(`inputs: ${formatFieldList(contract.inputs)}`);
  lines.push(`outputs: ${formatFieldList(contract.outputs)}`);
  if (contract.issues.length > 0) {
    lines.push("issues:");
    for (const entry of contract.issues) {
      lines.push(`  - ${entry.severity}:${entry.code} ${entry.message}`);
    }
  }
  return lines.join("\n");
}

export function validateWorkerDispatchPayload(contract: WorkerContract, payload: unknown): WorkerPayloadValidationReport {
  const issues: WorkerPayloadIssue[] = [];
  if (!isRecord(payload)) {
    return {
      passed: false,
      issues: [{ code: "invalid_payload", path: "$", message: "worker dispatch payload must be an object" }],
      accepted_inputs: contract.inputs.map((field) => field.name).sort(),
      missing_inputs: contract.inputs.filter((field) => field.required === true).map((field) => field.name).sort(),
      unknown_inputs: [],
    };
  }

  const inputNames = new Set(contract.inputs.map((field) => field.name));
  const missingInputs: string[] = [];
  const unknownInputs = Object.keys(payload).filter((key) => !inputNames.has(key)).sort();

  for (const key of unknownInputs) {
    issues.push({ code: "unknown_input", path: key, message: `payload includes undeclared worker input: ${key}` });
  }

  for (const field of contract.inputs) {
    const value = payload[field.name];
    if (value === undefined || value === null) {
      if (field.required === true) {
        missingInputs.push(field.name);
        issues.push({ code: "missing_required_input", path: field.name, message: `missing required worker input: ${field.name}` });
      }
      continue;
    }
    if (!matchesDeclaredType(value, field.type)) {
      issues.push({ code: "type_mismatch", path: field.name, message: `input ${field.name} does not match declared type ${field.type}` });
    }
  }

  return {
    passed: issues.length === 0,
    issues,
    accepted_inputs: [...inputNames].sort(),
    missing_inputs: missingInputs.sort(),
    unknown_inputs: unknownInputs,
  };
}

function parseContractFields(signature: string, direction: ContractFieldDirection, issues: WorkerContractIssue[]): ContractField[] {
  const table = findTable(signature, direction);
  if (table === null) return [];

  const headers = table.headers.map(normalizeHeader);
  const nameIndex = firstIndex(headers, direction === "input" ? ["input", "field", "name"] : ["output", "field", "name"]);
  const typeIndex = firstIndex(headers, ["type"]);
  const requiredIndex = firstIndex(headers, ["required"]);
  const descriptionIndex = firstIndex(headers, ["description", "notes"]);

  if (nameIndex === -1 || typeIndex === -1) {
    issues.push(issue("error", `${direction}_table_malformed`, `${capitalize(direction)} table must include a name column and a Type column.`));
    return [];
  }

  return table.rows.flatMap((row) => {
    const name = cleanCell(row[nameIndex] ?? "");
    const type = cleanCell(row[typeIndex] ?? "");
    if (name.length === 0 || type.length === 0) return [];
    return [{
      name,
      type,
      direction,
      required: requiredIndex === -1 ? (direction === "output" ? true : null) : parseRequired(row[requiredIndex] ?? ""),
      description: descriptionIndex === -1 ? "" : cleanCell(row[descriptionIndex] ?? ""),
    }];
  });
}

interface MarkdownTable {
  readonly headers: readonly string[];
  readonly rows: readonly string[][];
}

function findTable(section: string, direction: ContractFieldDirection): MarkdownTable | null {
  const lines = section.split(/\r?\n/);
  const labels = direction === "input" ? ["input", "inputs"] : ["output", "outputs"];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const normalized = line.toLowerCase();
    const nearLabel = labels.some((label) => normalized.includes(label));
    if (!nearLabel && !normalized.trim().startsWith("|")) continue;

    for (let j = i; j < Math.min(lines.length - 1, i + 5); j += 1) {
      const headerLine = lines[j] ?? "";
      const separatorLine = lines[j + 1] ?? "";
      if (!isTableLine(headerLine) || !isSeparatorLine(separatorLine)) continue;
      const headers = splitTableRow(headerLine);
      const headerText = headers.map(normalizeHeader).join(" ");
      if (!labels.some((label) => headerText.includes(label)) && !nearLabel) continue;
      const rows: string[][] = [];
      for (let k = j + 2; k < lines.length; k += 1) {
        const row = lines[k] ?? "";
        if (!isTableLine(row)) break;
        rows.push(splitTableRow(row));
      }
      return { headers, rows };
    }
  }

  return null;
}

function safeFrontmatter(raw: string): Map<string, string | string[]> {
  try {
    return parseFrontmatter(raw);
  } catch {
    return new Map<string, string | string[]>();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesDeclaredType(value: unknown, declaredType: string): boolean {
  const normalized = declaredType.trim().replace(/`/gu, "");
  if (normalized.length === 0 || normalized === "unknown" || normalized === "any") return true;
  if (isStringLiteralUnion(normalized)) return matchesStringLiteralUnion(value, normalized);
  if (/^string(?:\[\])?$/u.test(normalized)) return Array.isArray(value) ? value.every((item) => typeof item === "string") : typeof value === "string";
  if (/^(number|integer)$/u.test(normalized)) return typeof value === "number" && Number.isFinite(value) && (normalized !== "integer" || Number.isInteger(value));
  if (normalized === "boolean") return typeof value === "boolean";
  if (normalized === "object" || normalized === "Record<string, unknown>" || normalized === "Record<string,unknown>") return isRecord(value);
  if (normalized.endsWith("[]")) return Array.isArray(value);
  return true;
}

function isStringLiteralUnion(declaredType: string): boolean {
  return declaredType.split("|").every((part) => /^\s*["'][^"']+["']\s*$/u.test(part));
}

function matchesStringLiteralUnion(value: unknown, declaredType: string): boolean {
  if (typeof value !== "string") return false;
  const allowed = declaredType.split("|").map((part) => part.trim().replace(/^['"]|['"]$/gu, ""));
  return allowed.includes(value);
}

function parseFrontmatter(raw: string): Map<string, string | string[]> {
  const lines = raw.split(/\r?\n/);
  if (lines[0] !== "---") throw new Error("missing frontmatter");
  const end = lines.findIndex((line, idx) => idx > 0 && line === "---");
  if (end === -1) throw new Error("missing closing frontmatter");

  const values = new Map<string, string | string[]>();
  let listKey: string | null = null;
  for (const line of lines.slice(1, end)) {
    const keyMatch = /^([a-zA-Z_][a-zA-Z0-9_]*):(?:\s*(.*))?$/.exec(line);
    if (keyMatch !== null) {
      const key = keyMatch[1] ?? "";
      const value = keyMatch[2] ?? "";
      if (value.trim().length === 0) {
        values.set(key, []);
        listKey = key;
      } else {
        values.set(key, cleanQuoted(value.trim()));
        listKey = null;
      }
      continue;
    }
    const itemMatch = /^\s+-\s+(.*)$/.exec(line);
    if (itemMatch !== null && listKey !== null) {
      const existing = values.get(listKey);
      if (Array.isArray(existing)) existing.push(cleanQuoted(itemMatch[1]?.trim() ?? ""));
    }
  }
  return values;
}

function extractSection(content: string, heading: string): string {
  const re = new RegExp(`^#{1,3}\\s+${heading}\\s*$`, "imu");
  const match = re.exec(content);
  if (match === null) return "";
  const start = match.index + match[0].length;
  const rest = content.slice(start);
  const next = /^#{1,3}\s+\S.*$/mu.exec(rest);
  return next === null ? rest : rest.slice(0, next.index);
}

function readString(values: Map<string, string | string[]>, key: string): string | null {
  const value = values.get(key);
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readStringList(values: Map<string, string | string[]>, key: string): string[] {
  const value = values.get(key);
  return Array.isArray(value) ? value.filter((item) => item.length > 0) : [];
}

function isTableLine(line: string): boolean {
  return line.trim().startsWith("|") && line.trim().endsWith("|");
}

function isSeparatorLine(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  const body = line.trim().replace(/^\|/u, "").replace(/\|$/u, "");
  const cells: string[] = [];
  let current = "";
  let escaped = false;

  for (const char of body) {
    if (escaped) {
      current += char === "|" ? "\\|" : `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  if (escaped) current += "\\";
  cells.push(current.trim());
  return cells;
}

function cleanCell(value: string): string {
  return value.replace(/`/gu, "").replace(/\\\|/gu, "|").replace(/\s+/gu, " ").trim();
}

function cleanQuoted(value: string): string {
  return value.replace(/^['"]|['"]$/gu, "");
}

function normalizeHeader(value: string): string {
  return cleanCell(value).toLowerCase().replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
}

function firstIndex(headers: readonly string[], candidates: readonly string[]): number {
  return headers.findIndex((header) => candidates.includes(header));
}

function parseRequired(value: string): boolean | null {
  const normalized = cleanCell(value).toLowerCase();
  if (["yes", "true", "required", "y"].includes(normalized)) return true;
  if (["no", "false", "optional", "n"].includes(normalized)) return false;
  return null;
}

function duplicateNames(fields: readonly ContractField[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const field of fields) {
    if (seen.has(field.name)) duplicates.add(field.name);
    seen.add(field.name);
  }
  return [...duplicates].sort();
}

function formatFieldList(fields: readonly ContractField[]): string {
  if (fields.length === 0) return "<none>";
  return fields.map((field) => `${field.name}:${field.type}`).join(", ");
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function issue(severity: ContractIssueSeverity, code: string, message: string): WorkerContractIssue {
  return { severity, code, message };
}
