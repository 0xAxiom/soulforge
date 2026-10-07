import { createHash } from "node:crypto";
import type { WorkflowDefinition } from "../../workflow-runner/src/index.js";

/**
 * Serializable workflow contract for registry/review surfaces.
 *
 * A WorkflowDefinition contains executable functions and cannot be safely stored
 * as data. WorkflowManifest keeps the replayable shape: step names, event
 * sockets, optional declared input/output keys, and hashes of implementation
 * source so reviewers can detect code drift without embedding code in the
 * manifest.
 */
export interface WorkflowManifestStep {
  readonly name: string;
  readonly index: number;
  readonly output_event_type: string;
  readonly run_hash: string;
  readonly input_keys: readonly string[];
  readonly output_keys: readonly string[];
  readonly description?: string | undefined;
}

export interface WorkflowManifest {
  readonly schema: "soulforge.workflow-manifest.v1";
  readonly pipeline_id: string;
  readonly version: string;
  readonly generated_at: string;
  readonly step_count: number;
  readonly steps: readonly WorkflowManifestStep[];
  readonly source_hash: string;
  readonly notes?: string | undefined;
}

export interface WorkflowStepManifestAnnotation {
  readonly inputKeys?: readonly string[] | undefined;
  readonly outputKeys?: readonly string[] | undefined;
  readonly description?: string | undefined;
}

export interface WorkflowManifestOptions {
  readonly version?: string | undefined;
  readonly generatedAt?: Date | string | undefined;
  readonly notes?: string | undefined;
  readonly annotations?: Readonly<Record<string, WorkflowStepManifestAnnotation>> | undefined;
}

export type WorkflowManifestIssueCode =
  | "schema_mismatch"
  | "pipeline_id_mismatch"
  | "version_mismatch"
  | "step_count_mismatch"
  | "step_added"
  | "step_removed"
  | "step_name_changed"
  | "event_type_changed"
  | "run_hash_changed"
  | "input_keys_changed"
  | "output_keys_changed";

export interface WorkflowManifestDiffIssue {
  readonly code: WorkflowManifestIssueCode;
  readonly detail: string;
  readonly step_index?: number | undefined;
  readonly step_name?: string | undefined;
}

export interface WorkflowManifestDiffReport {
  readonly changed: boolean;
  readonly breaking: boolean;
  readonly issues: readonly WorkflowManifestDiffIssue[];
}

const SCHEMA = "soulforge.workflow-manifest.v1" as const;

export function createWorkflowManifest(
  definition: WorkflowDefinition,
  options: WorkflowManifestOptions = {}
): WorkflowManifest {
  const generatedAt = resolveGeneratedAt(options.generatedAt);
  const annotations = options.annotations ?? {};
  const steps: WorkflowManifestStep[] = definition.steps.map((step, index) => {
    const annotation = annotations[step.name];
    const base: WorkflowManifestStep = {
      name: step.name,
      index,
      output_event_type: step.output_event_type,
      run_hash: sha256(step.run.toString()),
      input_keys: sortedUnique(annotation?.inputKeys ?? []),
      output_keys: sortedUnique(annotation?.outputKeys ?? [])
    };
    return annotation?.description === undefined ? base : { ...base, description: annotation.description };
  });
  const baseManifest = {
    schema: SCHEMA,
    pipeline_id: definition.pipelineId,
    version: options.version ?? "0.0.0",
    generated_at: generatedAt,
    step_count: steps.length,
    steps
  };
  const sourceHash = sha256(stableStringify(baseManifest));
  return options.notes === undefined
    ? { ...baseManifest, source_hash: sourceHash }
    : { ...baseManifest, source_hash: sourceHash, notes: options.notes };
}

export function exportWorkflowManifestJson(manifest: WorkflowManifest): string {
  return `${stableStringify(manifest)}\n`;
}

export function parseWorkflowManifestJson(json: string): WorkflowManifest {
  const parsed = JSON.parse(json) as WorkflowManifest;
  if (parsed.schema !== SCHEMA) {
    throw new Error(`Unsupported workflow manifest schema: ${String(parsed.schema)}`);
  }
  return parsed;
}

export function diffWorkflowManifests(
  before: WorkflowManifest,
  after: WorkflowManifest
): WorkflowManifestDiffReport {
  const issues: WorkflowManifestDiffIssue[] = [];

  if (before.schema !== after.schema) {
    issues.push({ code: "schema_mismatch", detail: `Schema changed from ${before.schema} to ${after.schema}.` });
  }
  if (before.pipeline_id !== after.pipeline_id) {
    issues.push({ code: "pipeline_id_mismatch", detail: `Pipeline id changed from ${before.pipeline_id} to ${after.pipeline_id}.` });
  }
  if (before.version !== after.version) {
    issues.push({ code: "version_mismatch", detail: `Version changed from ${before.version} to ${after.version}.` });
  }
  if (before.step_count !== after.step_count) {
    issues.push({ code: "step_count_mismatch", detail: `Step count changed from ${String(before.step_count)} to ${String(after.step_count)}.` });
  }

  const max = Math.max(before.steps.length, after.steps.length);
  for (let index = 0; index < max; index++) {
    const left = before.steps[index];
    const right = after.steps[index];
    if (left === undefined && right !== undefined) {
      issues.push({ code: "step_added", detail: `Step added at index ${String(index)}: ${right.name}.`, step_index: index, step_name: right.name });
      continue;
    }
    if (left !== undefined && right === undefined) {
      issues.push({ code: "step_removed", detail: `Step removed at index ${String(index)}: ${left.name}.`, step_index: index, step_name: left.name });
      continue;
    }
    if (left === undefined || right === undefined) continue;
    if (left.name !== right.name) {
      issues.push({ code: "step_name_changed", detail: `Step name at index ${String(index)} changed from ${left.name} to ${right.name}.`, step_index: index, step_name: right.name });
    }
    if (left.output_event_type !== right.output_event_type) {
      issues.push({ code: "event_type_changed", detail: `Step ${right.name} output_event_type changed from ${left.output_event_type} to ${right.output_event_type}.`, step_index: index, step_name: right.name });
    }
    if (left.run_hash !== right.run_hash) {
      issues.push({ code: "run_hash_changed", detail: `Step ${right.name} implementation hash changed.`, step_index: index, step_name: right.name });
    }
    if (left.input_keys.join("\u0000") !== right.input_keys.join("\u0000")) {
      issues.push({ code: "input_keys_changed", detail: `Step ${right.name} input key contract changed.`, step_index: index, step_name: right.name });
    }
    if (left.output_keys.join("\u0000") !== right.output_keys.join("\u0000")) {
      issues.push({ code: "output_keys_changed", detail: `Step ${right.name} output key contract changed.`, step_index: index, step_name: right.name });
    }
  }

  const breakingCodes = new Set<WorkflowManifestIssueCode>([
    "schema_mismatch",
    "pipeline_id_mismatch",
    "step_count_mismatch",
    "step_added",
    "step_removed",
    "step_name_changed",
    "event_type_changed",
    "input_keys_changed",
    "output_keys_changed"
  ]);

  return {
    changed: issues.length > 0,
    breaking: issues.some((issue) => breakingCodes.has(issue.code)),
    issues
  };
}

function resolveGeneratedAt(value: Date | string | undefined): string {
  if (value === undefined) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Workflow manifest generatedAt must be a valid Date or ISO timestamp.");
  return date.toISOString();
}

function sortedUnique(values: readonly string[]): readonly string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))].sort((a, b) => a.localeCompare(b));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value), null, 2);
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortValue(item));
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = sortValue(record[key]);
  }
  return sorted;
}
