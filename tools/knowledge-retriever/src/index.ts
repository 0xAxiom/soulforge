/**
 * tools/knowledge-retriever — deterministic retrieval over curated documents.
 *
 * Knowledge is not memory: these records are operator-curated corpus facts, not
 * session-derived user facts. The retriever is local-first, side-effect free,
 * and returns provenance so an agent can cite exactly which corpus chunk shaped
 * its answer.
 */

export interface KnowledgeDocument {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly uri?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface KnowledgeChunk {
  readonly id: string;
  readonly document_id: string;
  readonly title: string;
  readonly content: string;
  readonly uri?: string | undefined;
  readonly tags: readonly string[];
  readonly token_count: number;
}

export interface KnowledgeIndex {
  readonly documents: readonly KnowledgeDocument[];
  readonly chunks: readonly KnowledgeChunk[];
  readonly document_frequency: Readonly<Record<string, number>>;
  readonly chunk_count: number;
}

export interface BuildKnowledgeIndexOptions {
  /** Approximate max tokens per chunk. Paragraphs larger than this are windowed. Default: 120. */
  readonly max_chunk_tokens?: number;
  /** Ignore query/corpus tokens shorter than this. Default: 3. */
  readonly min_token_length?: number;
}

export interface RetrieveKnowledgeOptions {
  readonly top_k?: number;
  readonly min_score?: number;
  readonly required_tags?: readonly string[];
  readonly preferred_tags?: readonly string[];
}

export interface KnowledgeScoreComponents {
  readonly term_overlap: number;
  readonly idf_score: number;
  readonly title_boost: number;
  readonly tag_boost: number;
}

export interface KnowledgeMatch {
  readonly chunk_id: string;
  readonly document_id: string;
  readonly title: string;
  readonly uri?: string | undefined;
  readonly tags: readonly string[];
  readonly excerpt: string;
  readonly score: number;
  readonly matched_terms: readonly string[];
  readonly score_components: KnowledgeScoreComponents;
}

export interface KnowledgeRetrievalResult {
  readonly query: string;
  readonly matches: readonly KnowledgeMatch[];
  readonly top_k: number;
  readonly min_score: number;
  readonly corpus_chunks: number;
  readonly required_tags: readonly string[];
}

const DEFAULT_MAX_CHUNK_TOKENS = 120;
const DEFAULT_MIN_TOKEN_LENGTH = 3;
const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0.05;

export function buildKnowledgeIndex(
  documents: readonly KnowledgeDocument[],
  options: BuildKnowledgeIndexOptions = {}
): KnowledgeIndex {
  const maxChunkTokens = options.max_chunk_tokens ?? DEFAULT_MAX_CHUNK_TOKENS;
  const minTokenLength = options.min_token_length ?? DEFAULT_MIN_TOKEN_LENGTH;
  if (maxChunkTokens < 20) {
    throw new Error("max_chunk_tokens must be at least 20 so chunks preserve context.");
  }

  const seen = new Set<string>();
  const chunks: KnowledgeChunk[] = [];

  for (const doc of documents) {
    validateDocument(doc, seen);
    const tags = normalizeTags(doc.tags ?? []);
    const paragraphs = splitParagraphs(doc.content);
    let chunkOrdinal = 0;

    for (const paragraph of paragraphs) {
      const windows = windowText(paragraph, maxChunkTokens);
      for (const window of windows) {
        const tokens = tokenize(window, minTokenLength);
        if (tokens.length === 0) continue;
        chunks.push({
          id: `${doc.id}#${String(chunkOrdinal).padStart(3, "0")}`,
          document_id: doc.id,
          title: doc.title,
          content: window,
          uri: doc.uri,
          tags,
          token_count: tokens.length,
        });
        chunkOrdinal += 1;
      }
    }
  }

  const documentFrequency: Record<string, number> = {};
  for (const chunk of chunks) {
    for (const token of new Set(tokenize(`${chunk.title} ${chunk.content}`, minTokenLength))) {
      documentFrequency[token] = (documentFrequency[token] ?? 0) + 1;
    }
  }

  return {
    documents,
    chunks,
    document_frequency: documentFrequency,
    chunk_count: chunks.length,
  };
}

export function retrieveKnowledge(
  query: string,
  index: KnowledgeIndex,
  options: RetrieveKnowledgeOptions = {}
): KnowledgeRetrievalResult {
  const topK = options.top_k ?? DEFAULT_TOP_K;
  const minScore = options.min_score ?? DEFAULT_MIN_SCORE;
  const requiredTags = normalizeTags(options.required_tags ?? []);
  const preferredTags = normalizeTags(options.preferred_tags ?? []);
  if (topK < 1) throw new Error("top_k must be at least 1.");

  const queryTokens = Array.from(new Set(tokenize(query, DEFAULT_MIN_TOKEN_LENGTH)));
  if (queryTokens.length === 0 || index.chunk_count === 0) {
    return { query, matches: [], top_k: topK, min_score: minScore, corpus_chunks: index.chunk_count, required_tags: requiredTags };
  }

  const matches = index.chunks
    .filter((chunk) => requiredTags.every((tag) => chunk.tags.includes(tag)))
    .map((chunk) => scoreChunk(queryTokens, chunk, index, preferredTags))
    .filter((match) => match.score >= minScore)
    .sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id))
    .slice(0, topK);

  return {
    query,
    matches,
    top_k: topK,
    min_score: minScore,
    corpus_chunks: index.chunk_count,
    required_tags: requiredTags,
  };
}

function scoreChunk(
  queryTokens: readonly string[],
  chunk: KnowledgeChunk,
  index: KnowledgeIndex,
  preferredTags: readonly string[]
): KnowledgeMatch {
  const bodyTokens = new Set(tokenize(chunk.content, DEFAULT_MIN_TOKEN_LENGTH));
  const titleTokens = new Set(tokenize(chunk.title, DEFAULT_MIN_TOKEN_LENGTH));
  const matchedTerms = queryTokens.filter((token) => bodyTokens.has(token) || titleTokens.has(token));

  const idfSum = matchedTerms.reduce((sum, token) => {
    const df = index.document_frequency[token] ?? 0;
    return sum + Math.log((index.chunk_count + 1) / (df + 1)) + 1;
  }, 0);
  const maxIdf = queryTokens.reduce((sum, token) => {
    const df = index.document_frequency[token] ?? 0;
    return sum + Math.log((index.chunk_count + 1) / (df + 1)) + 1;
  }, 0);

  const termOverlap = matchedTerms.length / queryTokens.length;
  const idfScore = maxIdf === 0 ? 0 : idfSum / maxIdf;
  const titleHits = queryTokens.filter((token) => titleTokens.has(token)).length;
  const titleBoost = Math.min(0.15, titleHits * 0.05);
  const tagBoost = preferredTags.some((tag) => chunk.tags.includes(tag)) ? 0.1 : 0;
  const score = round(Math.min(1, termOverlap * 0.45 + idfScore * 0.45 + titleBoost + tagBoost));

  return {
    chunk_id: chunk.id,
    document_id: chunk.document_id,
    title: chunk.title,
    uri: chunk.uri,
    tags: chunk.tags,
    excerpt: makeExcerpt(chunk.content, matchedTerms),
    score,
    matched_terms: matchedTerms,
    score_components: {
      term_overlap: round(termOverlap),
      idf_score: round(idfScore),
      title_boost: round(titleBoost),
      tag_boost: round(tagBoost),
    },
  };
}

function validateDocument(doc: KnowledgeDocument, seen: Set<string>): void {
  if (!doc.id.trim()) throw new Error("KnowledgeDocument.id is required.");
  if (seen.has(doc.id)) throw new Error(`Duplicate knowledge document id: ${doc.id}`);
  seen.add(doc.id);
  if (!doc.title.trim()) throw new Error(`KnowledgeDocument ${doc.id} needs a title.`);
  if (!doc.content.trim()) throw new Error(`KnowledgeDocument ${doc.id} needs content.`);
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/g)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function windowText(text: string, maxTokens: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxTokens) return [text];
  const windows: string[] = [];
  for (let i = 0; i < words.length; i += maxTokens) {
    windows.push(words.slice(i, i + maxTokens).join(" "));
  }
  return windows;
}

function tokenize(text: string, minLength: number): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? []).filter(
    (token) => token.length >= minLength && !STOP_WORDS.has(token)
  );
}

function normalizeTags(tags: readonly string[]): string[] {
  return Array.from(new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))).sort();
}

function makeExcerpt(content: string, terms: readonly string[]): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= 220) return clean;
  const lower = clean.toLowerCase();
  const firstHit = terms.map((term) => lower.indexOf(term)).filter((pos) => pos >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, firstHit - 70);
  const end = Math.min(clean.length, start + 220);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "your", "with", "from", "that", "this", "what", "when", "where", "which", "into", "over", "under", "agent", "agents",
]);
