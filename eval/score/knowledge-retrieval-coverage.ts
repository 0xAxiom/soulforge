export type KnowledgeRetrievalCoverageIssueCode =
  | "missing_result"
  | "missing_field"
  | "invalid_value"
  | "missing_match"
  | "missing_expected_document"
  | "missing_matched_term"
  | "missing_provenance"
  | "missing_score_components";

export interface KnowledgeRetrievalCoverageIssue {
  readonly code: KnowledgeRetrievalCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface KnowledgeRetrievalCoverageOptions {
  /** Document ids that must appear in result.matches. */
  readonly expectedDocumentIds?: readonly string[];
  /** Query/corpus terms that must appear in at least one match.matched_terms entry. */
  readonly requiredMatchedTerms?: readonly string[];
  /** Minimum number of matches required. Defaults to 1. */
  readonly minMatches?: number;
  /** Require chunk/document/title/excerpt provenance on every match. Defaults to true. */
  readonly requireProvenance?: boolean;
  /** Require score_components on every match. Defaults to true. */
  readonly requireScoreComponents?: boolean;
}

export interface KnowledgeRetrievalCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly KnowledgeRetrievalCoverageIssue[];
  readonly coveredDocuments: readonly string[];
  readonly missingDocuments: readonly string[];
  readonly coveredTerms: readonly string[];
  readonly missingTerms: readonly string[];
}

const REQUIRED_RESULT_FIELDS = ["query", "matches", "top_k", "min_score", "corpus_chunks", "required_tags"] as const;
const REQUIRED_MATCH_FIELDS = ["chunk_id", "document_id", "title", "tags", "excerpt", "score", "matched_terms"] as const;
const REQUIRED_SCORE_COMPONENTS = ["term_overlap", "idf_score", "title_boost", "tag_boost"] as const;

export function scoreKnowledgeRetrievalCoverage(
  result: unknown,
  options: KnowledgeRetrievalCoverageOptions = {}
): KnowledgeRetrievalCoverageReport {
  const issues: KnowledgeRetrievalCoverageIssue[] = [];
  const expectedDocumentIds = normalize(options.expectedDocumentIds ?? []);
  const requiredTerms = normalize(options.requiredMatchedTerms ?? []);
  const minMatches = options.minMatches ?? 1;
  const requireProvenance = options.requireProvenance ?? true;
  const requireScoreComponents = options.requireScoreComponents ?? true;

  if (!isRecord(result)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_result", path: "$", message: "knowledge retrieval result must be an object" }],
      coveredDocuments: [],
      missingDocuments: expectedDocumentIds,
      coveredTerms: [],
      missingTerms: requiredTerms,
    };
  }

  for (const field of REQUIRED_RESULT_FIELDS) {
    if (result[field] === undefined || result[field] === null) {
      issues.push({ code: "missing_field", path: field, message: `missing required retrieval result field: ${field}` });
    }
  }

  validateString(result, "query", /\S/, issues);
  validateNumber(result, "top_k", issues, { integer: true, min: 1 });
  validateNumber(result, "min_score", issues, { min: 0, max: 1 });
  validateNumber(result, "corpus_chunks", issues, { integer: true, min: 0 });
  validateStringArray(result, "required_tags", issues);

  if (!Array.isArray(result.matches)) {
    issues.push({ code: "invalid_value", path: "matches", message: "matches must be an array" });
  }
  const matches = Array.isArray(result.matches) ? result.matches : [];
  if (matches.length < minMatches) {
    issues.push({ code: "missing_match", path: "matches", message: `expected at least ${String(minMatches)} matches, got ${String(matches.length)}` });
  }

  const coveredDocuments: string[] = [];
  const coveredTerms: string[] = [];

  matches.forEach((match, index) => {
    const path = `matches[${String(index)}]`;
    if (!isRecord(match)) {
      issues.push({ code: "invalid_value", path, message: "match must be an object" });
      return;
    }

    for (const field of REQUIRED_MATCH_FIELDS) {
      if (match[field] === undefined || match[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing required match field: ${field}` });
      }
    }

    validateString(match, "chunk_id", /\S/, issues, path);
    validateString(match, "document_id", /\S/, issues, path);
    validateString(match, "title", /\S/, issues, path);
    validateString(match, "excerpt", /\S/, issues, path);
    validateNumber(match, "score", issues, { min: 0, max: 1 }, path);
    validateStringArray(match, "tags", issues, path);
    validateStringArray(match, "matched_terms", issues, path);

    if (typeof match.document_id === "string" && match.document_id.trim().length > 0) coveredDocuments.push(match.document_id);
    if (Array.isArray(match.matched_terms)) {
      coveredTerms.push(...match.matched_terms.filter((term): term is string => typeof term === "string"));
    }

    if (requireProvenance) {
      const hasProvenance = typeof match.chunk_id === "string" && match.chunk_id.length > 0
        && typeof match.document_id === "string" && match.document_id.length > 0
        && typeof match.title === "string" && match.title.length > 0
        && typeof match.excerpt === "string" && match.excerpt.length > 0;
      if (!hasProvenance) {
        issues.push({ code: "missing_provenance", path, message: "match must include chunk_id, document_id, title, and excerpt provenance" });
      }
    }

    if (requireScoreComponents) {
      if (!isRecord(match.score_components)) {
        issues.push({ code: "missing_score_components", path: `${path}.score_components`, message: "match must expose deterministic score_components" });
      } else {
        for (const field of REQUIRED_SCORE_COMPONENTS) {
          validateNumber(match.score_components, field, issues, { min: 0, max: 1 }, `${path}.score_components`);
        }
      }
    }
  });

  const uniqueDocuments = Array.from(new Set(coveredDocuments)).sort();
  const uniqueTerms = Array.from(new Set(coveredTerms.map((term) => term.toLowerCase()))).sort();
  const missingDocuments = expectedDocumentIds.filter((id) => !uniqueDocuments.includes(id));
  const missingTerms = requiredTerms.filter((term) => !uniqueTerms.includes(term));

  for (const id of missingDocuments) {
    issues.push({ code: "missing_expected_document", path: "matches", message: `missing expected document id: ${id}` });
  }
  for (const term of missingTerms) {
    issues.push({ code: "missing_matched_term", path: "matches[].matched_terms", message: `missing required matched term: ${term}` });
  }

  const denominator = REQUIRED_RESULT_FIELDS.length + Math.max(minMatches, matches.length) * (REQUIRED_MATCH_FIELDS.length + (requireScoreComponents ? REQUIRED_SCORE_COMPONENTS.length : 0)) + expectedDocumentIds.length + requiredTerms.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredDocuments: uniqueDocuments,
    missingDocuments,
    coveredTerms: uniqueTerms,
    missingTerms,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalize(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))).sort();
}

function validateString(record: Record<string, unknown>, field: string, pattern: RegExp, issues: KnowledgeRetrievalCoverageIssue[], prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be a string matching ${pattern.toString()}` });
  }
}

function validateStringArray(record: Record<string, unknown>, field: string, issues: KnowledgeRetrievalCoverageIssue[], prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be a string array` });
  }
}

function validateNumber(record: Record<string, unknown>, field: string, issues: KnowledgeRetrievalCoverageIssue[], options: { readonly integer?: boolean; readonly min?: number; readonly max?: number }, prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  const valid = typeof value === "number" && Number.isFinite(value)
    && (!options.integer || Number.isInteger(value))
    && (options.min === undefined || value >= options.min)
    && (options.max === undefined || value <= options.max);
  if (!valid) {
    const range = `${options.min === undefined ? "" : ` >= ${String(options.min)}`}${options.max === undefined ? "" : ` <= ${String(options.max)}`}`;
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be a finite${options.integer ? " integer" : " number"}${range}` });
  }
}
