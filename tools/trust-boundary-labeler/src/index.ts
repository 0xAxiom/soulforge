export type TrustLabel = "trusted" | "untrusted" | "derived";

export interface LabeledChunk {
  readonly id: string;
  readonly label: TrustLabel;
  readonly text: string;
  readonly source?: string;
}

export interface PromptSection {
  readonly role: "system" | "developer" | "user" | "tool" | "assistant";
  readonly name: string;
  readonly text: string;
  readonly allowedLabels?: readonly TrustLabel[];
}

export type TrustBoundaryIssueCode =
  | "untrusted_in_control_section"
  | "missing_chunk_reference"
  | "duplicate_chunk_id"
  | "empty_chunk_text";

export interface TrustBoundaryIssue {
  readonly code: TrustBoundaryIssueCode;
  readonly message: string;
  readonly chunkId?: string;
  readonly section?: string;
}

export interface TrustBoundaryReport {
  readonly passed: boolean;
  readonly issues: readonly TrustBoundaryIssue[];
  readonly chunk_count: number;
  readonly section_count: number;
  readonly receipt: {
    readonly checked_at: string;
    readonly policy: "untrusted-content-must-stay-out-of-control-sections";
    readonly chunk_ids: readonly string[];
  };
}

const CONTROL_ROLES = new Set<PromptSection["role"]>(["system", "developer"]);

export function labelChunk(input: {
  readonly id: string;
  readonly text: string;
  readonly label?: TrustLabel;
  readonly source?: string;
}): LabeledChunk {
  return {
    id: normalizeId(input.id),
    label: input.label ?? "untrusted",
    text: input.text,
    ...(input.source === undefined ? {} : { source: input.source }),
  };
}

export function renderQuotedContext(chunks: readonly LabeledChunk[]): string {
  return chunks
    .map((chunk) => {
      const source = chunk.source === undefined ? "" : ` source=${JSON.stringify(chunk.source)}`;
      return `<context_chunk id=${JSON.stringify(chunk.id)} trust=${JSON.stringify(chunk.label)}${source}>\n${chunk.text}\n</context_chunk>`;
    })
    .join("\n\n");
}

export function validatePromptTrustBoundary(input: {
  readonly chunks: readonly LabeledChunk[];
  readonly sections: readonly PromptSection[];
  readonly now?: Date;
}): TrustBoundaryReport {
  const issues: TrustBoundaryIssue[] = [];
  const seen = new Set<string>();

  for (const chunk of input.chunks) {
    if (chunk.text.trim().length === 0) {
      issues.push({ code: "empty_chunk_text", chunkId: chunk.id, message: `Chunk ${chunk.id} is empty.` });
    }
    if (seen.has(chunk.id)) {
      issues.push({ code: "duplicate_chunk_id", chunkId: chunk.id, message: `Chunk id ${chunk.id} is duplicated.` });
    }
    seen.add(chunk.id);
  }

  for (const section of input.sections) {
    const allowed = section.allowedLabels ?? (CONTROL_ROLES.has(section.role) ? ["trusted", "derived"] : ["trusted", "derived", "untrusted"]);
    for (const chunk of input.chunks) {
      const appears = section.text.includes(chunk.text) || section.text.includes(`<context_chunk id=${JSON.stringify(chunk.id)}`);
      if (!appears) {
        continue;
      }
      if (!allowed.includes(chunk.label)) {
        issues.push({
          code: "untrusted_in_control_section",
          chunkId: chunk.id,
          section: section.name,
          message: `Chunk ${chunk.id} (${chunk.label}) appears in ${section.role} section ${section.name}; quote it in user/tool context instead.`,
        });
      }
    }
  }

  for (const section of input.sections) {
    const references = Array.from(section.text.matchAll(/context_chunk id=["']([^"']+)["']/g)).map((match) => match[1]).filter((id): id is string => id !== undefined);
    for (const id of references) {
      if (!seen.has(id)) {
        issues.push({
          code: "missing_chunk_reference",
          section: section.name,
          chunkId: id,
          message: `Section ${section.name} references unknown context chunk ${id}.`,
        });
      }
    }
  }

  return {
    passed: issues.length === 0,
    issues,
    chunk_count: input.chunks.length,
    section_count: input.sections.length,
    receipt: {
      checked_at: (input.now ?? new Date()).toISOString(),
      policy: "untrusted-content-must-stay-out-of-control-sections",
      chunk_ids: input.chunks.map((chunk) => chunk.id),
    },
  };
}

function normalizeId(id: string): string {
  return id.trim().toLowerCase().replace(/[^a-z0-9._:-]+/g, "-").replace(/^-+|-+$/g, "") || "chunk";
}
