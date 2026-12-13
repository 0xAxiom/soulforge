/**
 * Deterministic A2A task-state and artifact boundary checks.
 *
 * A2A names pause states (input/auth required) and terminal states explicitly.
 * This primitive keeps those transitions replayable before an endpoint mutates
 * task state or emits a response artifact.
 */

export const A2A_TASK_STATES = [
  "submitted",
  "working",
  "input-required",
  "auth-required",
  "completed",
  "failed",
  "canceled",
  "rejected",
] as const;

export type A2ATaskState = (typeof A2A_TASK_STATES)[number];

const stateSet = new Set<string>(A2A_TASK_STATES);
const terminalStates = new Set<A2ATaskState>(["completed", "failed", "canceled", "rejected"]);
const transitions: Readonly<Record<A2ATaskState, readonly A2ATaskState[]>> = {
  submitted: ["working", "rejected", "canceled"],
  working: ["input-required", "auth-required", "completed", "failed", "canceled"],
  "input-required": ["working", "canceled", "rejected"],
  "auth-required": ["working", "canceled", "rejected"],
  completed: [],
  failed: [],
  canceled: [],
  rejected: [],
};

export interface TransitionResult {
  readonly valid: boolean;
  readonly from: string;
  readonly to: string;
  readonly code: "VALID" | "UNKNOWN_STATE" | "TERMINAL_STATE" | "INVALID_TRANSITION";
  readonly message: string;
}

export function planTaskTransition(from: string, to: string): TransitionResult {
  if (!stateSet.has(from) || !stateSet.has(to)) {
    return { valid: false, from, to, code: "UNKNOWN_STATE", message: `Unknown A2A task state: ${!stateSet.has(from) ? from : to}` };
  }
  const source = from as A2ATaskState;
  const target = to as A2ATaskState;
  if (terminalStates.has(source)) {
    return { valid: false, from, to, code: "TERMINAL_STATE", message: `Terminal task state cannot transition: ${from} → ${to}` };
  }
  if (!transitions[source].includes(target)) {
    return { valid: false, from, to, code: "INVALID_TRANSITION", message: `Unsupported A2A task transition: ${from} → ${to}` };
  }
  return { valid: true, from, to, code: "VALID", message: `A2A task transition accepted: ${from} → ${to}` };
}

export interface A2AArtifactPart {
  readonly kind: "text" | "data" | "file";
  readonly text?: string;
  readonly data?: unknown;
  readonly file?: { readonly uri: string };
}

export interface A2AArtifact {
  readonly artifactId: string;
  readonly name?: string;
  readonly parts: readonly A2AArtifactPart[];
}

export interface ArtifactIssue {
  readonly code: "INVALID_ARTIFACT" | "MISSING_ARTIFACT_ID" | "MISSING_PARTS" | "INVALID_PART";
  readonly path: string;
  readonly message: string;
}

export interface ArtifactValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ArtifactIssue[];
}

export function validateArtifact(value: unknown): ArtifactValidationResult {
  const issues: ArtifactIssue[] = [];
  if (!isRecord(value)) {
    return { valid: false, issues: [{ code: "INVALID_ARTIFACT", path: "", message: "Artifact must be an object" }] };
  }
  if (typeof value.artifactId !== "string" || value.artifactId.trim() === "") {
    issues.push({ code: "MISSING_ARTIFACT_ID", path: "artifactId", message: "Artifact requires a non-empty artifactId" });
  }
  if (!Array.isArray(value.parts) || value.parts.length === 0) {
    issues.push({ code: "MISSING_PARTS", path: "parts", message: "Artifact requires at least one part" });
  } else {
    value.parts.forEach((part, index) => {
      if (!isRecord(part) || !isValidPart(part)) {
        issues.push({ code: "INVALID_PART", path: `parts[${String(index)}]`, message: "Part must contain text, data, or file.uri matching its kind" });
      }
    });
  }
  return { valid: issues.length === 0, issues };
}

function isValidPart(value: Record<string, unknown>): boolean {
  if (value.kind === "text") return typeof value.text === "string";
  if (value.kind === "data") return "data" in value;
  if (value.kind === "file") return isRecord(value.file) && typeof value.file.uri === "string" && value.file.uri.length > 0;
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
