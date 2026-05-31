import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { validateStateFromSoul } from "../../../../tools/state-schema-validator/src/index.js";

// ── state_schema_validate ─────────────────────────────────────────────────────

export interface StateSchemaValidateInput {
  soul_path?: string;
  state: Record<string, unknown>;
}

export interface StateSchemaValidateOutput {
  soul_path: string;
  schema_found: boolean;
  valid: boolean;
  error_count: number;
  warning_count: number;
  issues: Array<{
    kind: "error" | "warning";
    code: string;
    key: string;
    message: string;
  }>;
}

const soulsDir = resolve(
  new URL("../../../..", import.meta.url).pathname,
  "souls/examples"
);

export function stateSchemaValidate(input: StateSchemaValidateInput): StateSchemaValidateOutput {
  const name = input.soul_path ?? "starter-soul.md";
  const absPath =
    name.includes("/") || name.includes("\\")
      ? resolve(name)
      : join(soulsDir, name.endsWith(".md") ? name : `${name}.md`);

  if (!existsSync(absPath)) {
    throw new Error(`Soul not found: ${absPath}`);
  }

  const result = validateStateFromSoul(absPath, input.state);

  return {
    soul_path: absPath,
    schema_found: result.schemaFound,
    valid: result.valid,
    error_count: result.errors.length,
    warning_count: result.warnings.length,
    issues: result.issues.map((issue) => ({
      kind: issue.kind,
      code: issue.code,
      key: issue.key,
      message: issue.message,
    })),
  };
}
