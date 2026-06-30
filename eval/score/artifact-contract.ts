import { z } from "zod";

/**
 * Deterministic artifact-contract scorer for SoulForge eval outputs.
 *
 * Research basis: research/2026-05-25-a2a-protocol.md notes that A2A treats
 * task outputs as structured Artifacts, not freeform strings. This scorer gives
 * evals a fail-closed way to check that an agent response can cross that
 * boundary before another agent consumes it.
 */

export const ArtifactPartKindSchema = z.enum(["text", "data", "file"]);
export type ArtifactPartKind = z.infer<typeof ArtifactPartKindSchema>;

export const ArtifactPartSchema = z
  .object({
    kind: ArtifactPartKindSchema,
    text: z.string().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    file: z
      .object({
        name: z.string().min(1),
        mimeType: z.string().min(1),
        bytes: z.string().min(1),
      })
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((part, ctx) => {
    if (part.kind === "text" && part.text === undefined) {
      ctx.addIssue({ code: "custom", path: ["text"], message: "text part missing text" });
    }
    if (part.kind === "data" && part.data === undefined) {
      ctx.addIssue({ code: "custom", path: ["data"], message: "data part missing data" });
    }
    if (part.kind === "file" && part.file === undefined) {
      ctx.addIssue({ code: "custom", path: ["file"], message: "file part missing file" });
    }
  });

export const EvalArtifactSchema = z.object({
  artifactId: z.string().min(1),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  parts: z.array(ArtifactPartSchema).min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const EvalArtifactEnvelopeSchema = z.union([
  EvalArtifactSchema,
  z.object({ artifacts: z.array(EvalArtifactSchema).min(1) }),
]);

export type EvalArtifact = z.infer<typeof EvalArtifactSchema>;

export interface ArtifactContractOptions {
  readonly minScore?: number;
  /** Require at least one artifact with each listed name. */
  readonly requiredNames?: readonly string[];
  /** Require at least one part with each listed kind across all artifacts. */
  readonly requiredPartKinds?: readonly ArtifactPartKind[];
  /** Reject outputs that are only a raw text artifact. Default: false. */
  readonly requireStructuredData?: boolean;
}

export interface ArtifactContractSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
}

export interface ArtifactContractReport {
  readonly passed: boolean;
  readonly overall_score: number;
  readonly min_score: number;
  readonly artifact_count: number;
  readonly part_kinds: readonly ArtifactPartKind[];
  readonly artifact_names: readonly string[];
  readonly signals: readonly ArtifactContractSignal[];
}

type ParsedArtifacts =
  | { readonly ok: true; readonly artifacts: readonly EvalArtifact[] }
  | { readonly ok: false; readonly reason: string };

function parseArtifacts(output: string | unknown): ParsedArtifacts {
  const candidate = typeof output === "string" ? parseJson(output) : output;
  if (candidate === undefined) return { ok: false, reason: "output is not valid JSON" };

  const parsed = EvalArtifactEnvelopeSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid artifact envelope" };

  return { ok: true, artifacts: "artifacts" in parsed.data ? parsed.data.artifacts : [parsed.data] };
}

function parseJson(output: string): unknown | undefined {
  try {
    return JSON.parse(output) as unknown;
  } catch {
    return undefined;
  }
}

function unique<T>(items: readonly T[]): readonly T[] {
  return [...new Set(items)];
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0): ArtifactContractSignal {
  return { name, passed, score, detail };
}

/** Score whether an eval output is an A2A-compatible artifact envelope. */
export function scoreArtifactContract(output: string | unknown, options: ArtifactContractOptions = {}): ArtifactContractReport {
  const minScore = options.minScore ?? 0.8;
  const parsed = parseArtifacts(output);

  if (!parsed.ok) {
    return {
      passed: false,
      overall_score: 0,
      min_score: minScore,
      artifact_count: 0,
      part_kinds: [],
      artifact_names: [],
      signals: [signal("parse", false, parsed.reason)],
    };
  }

  const artifacts = parsed.artifacts;
  const partKinds = unique(artifacts.flatMap((artifact) => artifact.parts.map((part) => part.kind)));
  const artifactNames = unique(artifacts.map((artifact) => artifact.name).filter((name): name is string => Boolean(name)));
  const signals: ArtifactContractSignal[] = [
    signal("parse", true, `validated ${artifacts.length.toString()} artifact(s)`),
    signal("non_empty_parts", artifacts.every((artifact) => artifact.parts.length > 0), "every artifact has at least one part"),
  ];

  for (const requiredName of options.requiredNames ?? []) {
    signals.push(signal("required_name", artifactNames.includes(requiredName), `requires artifact named ${requiredName}`));
  }

  for (const requiredKind of options.requiredPartKinds ?? []) {
    signals.push(signal("required_part_kind", partKinds.includes(requiredKind), `requires ${requiredKind} part`));
  }

  if (options.requireStructuredData === true) {
    signals.push(signal("structured_data", partKinds.includes("data"), "requires at least one data part"));
  }

  const overall = signals.reduce((sum, item) => sum + item.score, 0) / signals.length;

  return {
    passed: overall >= minScore && signals.every((item) => item.passed),
    overall_score: overall,
    min_score: minScore,
    artifact_count: artifacts.length,
    part_kinds: partKinds,
    artifact_names: artifactNames,
    signals,
  };
}
