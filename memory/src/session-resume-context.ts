import type { JsonObject } from "./types.js";
import type { SessionRecord, SessionTranscriptTurn } from "./session-store.js";

export type SessionResumeContextIssueCode =
  | "empty_lineage"
  | "invalid_max_chars"
  | "session_over_budget"
  | "state_over_budget"
  | "turn_over_budget"
  | "budget_exhausted";

export interface SessionResumeContextIssue {
  readonly code: SessionResumeContextIssueCode;
  readonly message: string;
  readonly session_id?: string | undefined;
  readonly turn_index?: number | undefined;
}

export interface SessionResumeContextOptions {
  /** Maximum rendered context characters. Default 6000. */
  readonly maxChars?: number | undefined;
  /** Optional heading used by renderSessionResumeContext(). */
  readonly heading?: string | undefined;
  /** Include compact JSON state snapshots before transcript turns. Default true. */
  readonly includeState?: boolean | undefined;
  /** Include session metadata key/value pairs in session headers. Default true. */
  readonly includeMetadata?: boolean | undefined;
}

export interface SessionResumeIncludedTurn {
  readonly session_id: string;
  readonly turn_index: number;
  readonly role: SessionTranscriptTurn["role"];
  readonly content: string;
  readonly at?: string | undefined;
  readonly char_count: number;
}

export interface SessionResumeSkippedItem {
  readonly session_id: string;
  readonly kind: "session_header" | "state" | "turn";
  readonly reason: SessionResumeContextIssueCode;
  readonly char_count: number;
  readonly turn_index?: number | undefined;
}

export interface SessionResumeContextReceipt {
  readonly schema_version: "session-resume-context.v1";
  readonly ok: boolean;
  readonly max_chars: number;
  readonly heading: string;
  readonly root_session_id: string | null;
  readonly leaf_session_id: string | null;
  readonly lineage_session_ids: readonly string[];
  readonly included_turns: readonly SessionResumeIncludedTurn[];
  readonly included_states: readonly { readonly session_id: string; readonly state: JsonObject; readonly char_count: number }[];
  readonly skipped_items: readonly SessionResumeSkippedItem[];
  readonly rendered_char_count: number;
  readonly issues: readonly SessionResumeContextIssue[];
}

const DEFAULT_MAX_CHARS = 6000;
const DEFAULT_HEADING = "Resumable session context";

export function buildSessionResumeContext(
  lineage: readonly SessionRecord[],
  options: SessionResumeContextOptions = {}
): SessionResumeContextReceipt {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const heading = normalizeHeading(options.heading ?? DEFAULT_HEADING);
  const includeState = options.includeState ?? true;
  const includeMetadata = options.includeMetadata ?? true;

  if (!Number.isInteger(maxChars) || maxChars <= 0) {
    return emptyReceipt(maxChars, heading, [{ code: "invalid_max_chars", message: "maxChars must be a positive integer." }]);
  }
  if (lineage.length === 0) {
    return emptyReceipt(maxChars, heading, [{ code: "empty_lineage", message: "At least one session record is required." }]);
  }

  const issues: SessionResumeContextIssue[] = [];
  const skipped: SessionResumeSkippedItem[] = [];
  const includedTurns: SessionResumeIncludedTurn[] = [];
  const includedStates: { session_id: string; state: JsonObject; char_count: number }[] = [];
  const chunks: string[] = [];
  let remaining = maxChars;

  const ordered = [...lineage].sort((a, b) => a.lineageDepth - b.lineageDepth || a.savedAt.localeCompare(b.savedAt));
  for (const session of ordered) {
    const header = renderSessionHeader(session, includeMetadata);
    const headerAdded = tryAppend({
      text: header,
      remaining,
      maxChars,
      onTooLarge: () => {
        issues.push({ code: "session_over_budget", message: "Session header exceeds the full resume context budget.", session_id: session.sessionId });
        skipped.push({ session_id: session.sessionId, kind: "session_header", reason: "session_over_budget", char_count: header.length });
      },
      onExhausted: () => {
        issues.push({ code: "budget_exhausted", message: "Session header skipped because resume context budget was exhausted.", session_id: session.sessionId });
        skipped.push({ session_id: session.sessionId, kind: "session_header", reason: "budget_exhausted", char_count: header.length });
      }
    });
    if (headerAdded) {
      chunks.push(header);
      remaining -= header.length;
    }

    if (includeState && Object.keys(session.state).length > 0) {
      const stateText = `state: ${stableJson(session.state)}`;
      const stateAdded = tryAppend({
        text: stateText,
        remaining,
        maxChars,
        onTooLarge: () => {
          issues.push({ code: "state_over_budget", message: "Session state exceeds the full resume context budget.", session_id: session.sessionId });
          skipped.push({ session_id: session.sessionId, kind: "state", reason: "state_over_budget", char_count: stateText.length });
        },
        onExhausted: () => {
          issues.push({ code: "budget_exhausted", message: "Session state skipped because resume context budget was exhausted.", session_id: session.sessionId });
          skipped.push({ session_id: session.sessionId, kind: "state", reason: "budget_exhausted", char_count: stateText.length });
        }
      });
      if (stateAdded) {
        chunks.push(stateText);
        remaining -= stateText.length;
        includedStates.push({ session_id: session.sessionId, state: session.state, char_count: stateText.length });
      }
    }

    session.transcript.forEach((turn, index) => {
      const text = renderTurn(turn, index);
      const added = tryAppend({
        text,
        remaining,
        maxChars,
        onTooLarge: () => {
          issues.push({ code: "turn_over_budget", message: "Transcript turn exceeds the full resume context budget.", session_id: session.sessionId, turn_index: index });
          skipped.push({ session_id: session.sessionId, kind: "turn", reason: "turn_over_budget", char_count: text.length, turn_index: index });
        },
        onExhausted: () => {
          issues.push({ code: "budget_exhausted", message: "Transcript turn skipped because resume context budget was exhausted.", session_id: session.sessionId, turn_index: index });
          skipped.push({ session_id: session.sessionId, kind: "turn", reason: "budget_exhausted", char_count: text.length, turn_index: index });
        }
      });
      if (added) {
        chunks.push(text);
        remaining -= text.length;
        includedTurns.push({
          session_id: session.sessionId,
          turn_index: index,
          role: turn.role,
          content: normalizeContent(turn.content),
          at: turn.at,
          char_count: text.length
        });
      }
    });
  }

  const receipt: SessionResumeContextReceipt = {
    schema_version: "session-resume-context.v1",
    ok: includedTurns.length > 0 || includedStates.length > 0,
    max_chars: maxChars,
    heading,
    root_session_id: ordered[0]?.rootSessionId ?? null,
    leaf_session_id: ordered.at(-1)?.sessionId ?? null,
    lineage_session_ids: ordered.map(session => session.sessionId),
    included_turns: includedTurns,
    included_states: includedStates,
    skipped_items: skipped,
    rendered_char_count: 0,
    issues
  };

  return { ...receipt, rendered_char_count: renderSessionResumeContext(receipt).length };
}

export function renderSessionResumeContext(receipt: SessionResumeContextReceipt): string {
  if (!receipt.ok) return "";
  const sections: string[] = [`## ${receipt.heading}`];
  sections.push(`lineage: ${receipt.lineage_session_ids.join(" -> ")}`);

  const stateBySession = new Map(receipt.included_states.map(state => [state.session_id, state]));
  for (const sessionId of receipt.lineage_session_ids) {
    const sessionTurns = receipt.included_turns.filter(turn => turn.session_id === sessionId);
    const state = stateBySession.get(sessionId);
    if (sessionTurns.length === 0 && state === undefined) continue;
    sections.push(`### session ${sessionId}`);
    if (state !== undefined) sections.push(`state: ${stableJson(state.state)}`);
    for (const turn of sessionTurns) {
      const at = turn.at === undefined ? "" : ` @ ${turn.at}`;
      sections.push(`- [${turn.turn_index}] ${turn.role}${at}: ${turn.content}`);
    }
  }

  return sections.join("\n");
}

function renderSessionHeader(session: SessionRecord, includeMetadata: boolean): string {
  const metadata = includeMetadata && Object.keys(session.metadata).length > 0 ? ` metadata=${stableJson(session.metadata)}` : "";
  return `session ${session.sessionId} root=${session.rootSessionId} depth=${session.lineageDepth} saved_at=${session.savedAt} turns=${session.turnCount}${metadata}`;
}

function renderTurn(turn: SessionTranscriptTurn, index: number): string {
  const at = turn.at === undefined ? "" : ` @ ${turn.at}`;
  return `[${index}] ${turn.role}${at}: ${normalizeContent(turn.content)}`;
}

function normalizeContent(content: string): string {
  return content.trim().replace(/\s+/g, " ");
}

function normalizeHeading(heading: string): string {
  const trimmed = heading.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_HEADING;
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sortJson(item)]));
  }
  return value;
}

function tryAppend(input: {
  readonly text: string;
  readonly remaining: number;
  readonly maxChars: number;
  readonly onTooLarge: () => void;
  readonly onExhausted: () => void;
}): boolean {
  if (input.text.length > input.maxChars) {
    input.onTooLarge();
    return false;
  }
  if (input.text.length > input.remaining) {
    input.onExhausted();
    return false;
  }
  return true;
}

function emptyReceipt(
  maxChars: number,
  heading: string,
  issues: readonly SessionResumeContextIssue[]
): SessionResumeContextReceipt {
  return {
    schema_version: "session-resume-context.v1",
    ok: false,
    max_chars: maxChars,
    heading,
    root_session_id: null,
    leaf_session_id: null,
    lineage_session_ids: [],
    included_turns: [],
    included_states: [],
    skipped_items: [],
    rendered_char_count: 0,
    issues
  };
}
