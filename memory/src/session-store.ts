/**
 * memory/src/session-store.ts — session-level context persistence.
 *
 * Pattern from Claude Agent SDK research (research/2026-05-26-claude-agent-sdk.md):
 * "session-level context resume — not semantic recall, but full-history continuation.
 * Useful for long-horizon agents where re-establishing context from scratch on each
 * invocation is expensive."
 *
 * Distinct from other memory primitives:
 *   - ShortTermMemory: in-process only, dies with the process
 *   - LongTermMemoryStore: key/value, not session-oriented
 *   - ReflectionPipeline: produces summaries/facts, discards the raw transcript
 *   - SqliteRecallStore: semantic search over documents
 *
 * SessionStore saves the full transcript + state so an agent can resume exactly where
 * it stopped — same context window, same tool state, no re-derivation required.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import type { Database as DatabaseHandle } from "better-sqlite3";
import type { Clock, JsonObject, JsonValue } from "./types.js";
import { systemClock } from "./types.js";

// ─── Public types ─────────────────────────────────────────────────────────────

export type SessionTranscriptRole = "user" | "assistant" | "tool" | "system";

export interface SessionTranscriptTurn {
  readonly role: SessionTranscriptRole;
  readonly content: string;
  readonly at?: string | undefined;
}

export interface SaveSessionInput {
  readonly sessionId: string;
  /** Optional parent session when this record resumes, compresses, or forks an earlier run. */
  readonly parentSessionId?: string | undefined;
  readonly transcript: readonly SessionTranscriptTurn[];
  /** Arbitrary JSON state snapshot — tool state, workflow position, etc. */
  readonly state?: JsonObject | undefined;
  readonly tags?: readonly string[] | undefined;
  /**
   * TTL in milliseconds. Omit for no expiry.
   * Typical: 7 * 24 * 60 * 60 * 1000 (7 days) for in-progress work.
   */
  readonly ttlMs?: number | undefined;
  /** Free-form metadata: soulVersion, modelName, etc. */
  readonly metadata?: Record<string, string> | undefined;
}

export interface SessionRecord {
  readonly sessionId: string;
  readonly parentSessionId: string | null;
  readonly rootSessionId: string;
  readonly lineageDepth: number;
  readonly transcript: readonly SessionTranscriptTurn[];
  readonly state: JsonObject;
  readonly tags: readonly string[];
  readonly metadata: Record<string, string>;
  readonly savedAt: string;
  readonly expiresAt: string | null;
  readonly turnCount: number;
}

export interface AppendSessionTurnInput {
  readonly sessionId: string;
  readonly turn: SessionTranscriptTurn;
}

export interface ListSessionsInput {
  readonly tag?: string | undefined;
  readonly limit?: number | undefined;
  readonly includeExpired?: boolean | undefined;
}

export type SessionStateWriteIssueCode =
  | "session_not_found"
  | "session_expired"
  | "no_state_changes"
  | "stale_state";

export interface SessionStateWriteInput {
  readonly sessionId: string;
  /** Keys to merge into the session's current state snapshot. */
  readonly set?: JsonObject | undefined;
  /** Keys to remove from the session's current state snapshot. */
  readonly deleteKeys?: readonly string[] | undefined;
  /** Reject the write when the persisted state has changed since it was read. */
  readonly expectedStateHash?: string | undefined;
  /** Optional correlation fields copied into the replay receipt. */
  readonly traceId?: string | undefined;
  readonly turnId?: string | undefined;
  readonly reason?: string | undefined;
}

export interface SessionStateWriteReceipt {
  readonly receiptType: "session_state_write";
  readonly ok: boolean;
  readonly sessionId: string;
  readonly writtenAt: string;
  readonly setKeys: readonly string[];
  readonly deletedKeys: readonly string[];
  readonly stateBefore: JsonObject;
  readonly stateAfter: JsonObject;
  readonly issueCode?: SessionStateWriteIssueCode | undefined;
  readonly reason?: string | undefined;
  readonly traceId?: string | undefined;
  readonly turnId?: string | undefined;
}

// ─── Internal row shape ───────────────────────────────────────────────────────

interface SessionRow {
  readonly session_id: string;
  readonly parent_session_id: string | null;
  readonly root_session_id: string | null;
  readonly lineage_depth: number | null;
  readonly transcript_json: string;
  readonly state_json: string;
  readonly tags_json: string;
  readonly metadata_json: string;
  readonly saved_at: string;
  readonly expires_at: string | null;
  readonly turn_count: number;
}

// ─── SessionStore ─────────────────────────────────────────────────────────────

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "sessions", "migrations");

export class SessionStore {
  private readonly db: DatabaseHandle;
  private readonly clock: Clock;

  constructor(path: string, clock: Clock = systemClock) {
    this.db = openDatabase(path);
    this.clock = clock;
    this.db.pragma("journal_mode = WAL");
    runMigrations(this.db);
  }

  /**
   * Save or overwrite a session. Subsequent saves with the same sessionId
   * update the record (upsert) so callers can checkpoint incrementally.
   */
  save(input: SaveSessionInput): SessionRecord {
    const now = this.clock.now().toISOString();
    const state = input.state ?? {};
    const tags = input.tags ?? [];
    const metadata = input.metadata ?? {};
    const parent = input.parentSessionId === undefined ? null : this.resume(input.parentSessionId);
    const rootSessionId = parent === null ? input.sessionId : parent.rootSessionId;
    const lineageDepth = parent === null ? 0 : parent.lineageDepth + 1;
    const expiresAt =
      input.ttlMs === undefined
        ? null
        : new Date(this.clock.now().getTime() + input.ttlMs).toISOString();

    this.db
      .prepare(
        `INSERT INTO sessions
           (session_id, parent_session_id, root_session_id, lineage_depth,
            transcript_json, state_json, tags_json, metadata_json,
            saved_at, expires_at, turn_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           parent_session_id = excluded.parent_session_id,
           root_session_id   = excluded.root_session_id,
           lineage_depth     = excluded.lineage_depth,
           transcript_json = excluded.transcript_json,
           state_json      = excluded.state_json,
           tags_json       = excluded.tags_json,
           metadata_json   = excluded.metadata_json,
           saved_at        = excluded.saved_at,
           expires_at      = excluded.expires_at,
           turn_count      = excluded.turn_count`
      )
      .run(
        input.sessionId,
        input.parentSessionId ?? null,
        rootSessionId,
        lineageDepth,
        JSON.stringify(input.transcript),
        JSON.stringify(state),
        JSON.stringify(tags),
        JSON.stringify(metadata),
        now,
        expiresAt,
        input.transcript.length
      );

    return {
      sessionId: input.sessionId,
      parentSessionId: input.parentSessionId ?? null,
      rootSessionId,
      lineageDepth,
      transcript: input.transcript,
      state,
      tags,
      metadata,
      savedAt: now,
      expiresAt,
      turnCount: input.transcript.length
    };
  }

  /**
   * Append one transcript turn atomically without requiring callers to read and
   * rewrite the full session. Returns null when the session is missing/expired.
   */
  appendTurn(input: AppendSessionTurnInput): SessionRecord | null {
    const session = this.resume(input.sessionId);
    if (session === null) return null;

    const transcript = [...session.transcript, input.turn];
    const savedAt = this.clock.now().toISOString();
    this.db
      .prepare("UPDATE sessions SET transcript_json = ?, saved_at = ?, turn_count = ? WHERE session_id = ?")
      .run(JSON.stringify(transcript), savedAt, transcript.length, input.sessionId);

    return {
      ...session,
      transcript,
      savedAt,
      turnCount: transcript.length
    };
  }

  /**
   * Retrieve a session by ID for resumption. Returns null if not found or expired.
   * Callers should pass the returned transcript directly into the agent's context.
   */
  resume(sessionId: string): SessionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE session_id = ?")
      .get(sessionId) as SessionRow | undefined;

    if (!row) return null;

    if (row.expires_at !== null && row.expires_at < this.clock.now().toISOString()) {
      return null;
    }

    return rowToRecord(row);
  }

  /**
   * List sessions, newest first.
   * Expired sessions are excluded unless includeExpired is true.
   */
  list(input: ListSessionsInput = {}): SessionRecord[] {
    const { tag, limit = 50, includeExpired = false } = input;
    const now = this.clock.now().toISOString();

    let query = "SELECT * FROM sessions";
    const params: (string | number)[] = [];

    const conditions: string[] = [];
    if (!includeExpired) {
      conditions.push("(expires_at IS NULL OR expires_at > ?)");
      params.push(now);
    }
    if (tag !== undefined) {
      conditions.push("EXISTS (SELECT 1 FROM json_each(tags_json) WHERE json_each.value = ?)");
      params.push(tag);
    }
    if (conditions.length > 0) {
      query += " WHERE " + conditions.join(" AND ");
    }

    query += " ORDER BY saved_at DESC LIMIT ?";
    params.push(limit);

    const rows = this.db.prepare(query).all(...params) as SessionRow[];

    return rows.map(rowToRecord);
  }

  /**
   * Return the available parent→child chain for a session. Missing or expired
   * ancestors are retention boundaries, not resume failures: callers still get
   * the deepest available suffix so compressed/forked sessions remain usable.
   */
  lineage(sessionId: string): SessionRecord[] {
    const leaf = this.resume(sessionId);
    if (leaf === null) return [];

    const chain: SessionRecord[] = [leaf];
    const seen = new Set<string>([leaf.sessionId]);
    let cursor: string | null = leaf.parentSessionId;

    while (cursor !== null) {
      if (seen.has(cursor)) break;
      const parent = this.resume(cursor);
      if (parent === null) break;
      chain.unshift(parent);
      seen.add(parent.sessionId);
      cursor = parent.parentSessionId;
    }

    return chain;
  }

  /**
   * Merge/delete keys in a persisted session state snapshot without rewriting the
   * transcript. This is the durable shared-state whiteboard boundary for long
   * running agents: specialists can write structured handoff state while the
   * session transcript remains append-only and resumable.
   */
  writeState(input: SessionStateWriteInput): SessionStateWriteReceipt {
    const now = this.clock.now().toISOString();
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE session_id = ?")
      .get(input.sessionId) as SessionRow | undefined;

    if (!row) {
      return this.stateWriteReceipt(input, now, {}, {}, [], [], "session_not_found");
    }

    if (row.expires_at !== null && row.expires_at < now) {
      const expiredState = JSON.parse(row.state_json) as JsonObject;
      return this.stateWriteReceipt(input, now, expiredState, expiredState, [], [], "session_expired");
    }

    const stateBefore = JSON.parse(row.state_json) as JsonObject;
    if (input.expectedStateHash !== undefined && input.expectedStateHash !== hashSessionState(stateBefore)) {
      return this.stateWriteReceipt(input, now, stateBefore, stateBefore, [], [], "stale_state");
    }
    const nextState: Record<string, JsonValue> = { ...stateBefore };
    const setEntries = Object.entries(input.set ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const deleteKeys = [...new Set(input.deleteKeys ?? [])].sort();

    if (setEntries.length === 0 && deleteKeys.length === 0) {
      return this.stateWriteReceipt(input, now, stateBefore, stateBefore, [], [], "no_state_changes");
    }

    for (const [key, value] of setEntries) {
      nextState[key] = value;
    }

    const deleted = new Set(deleteKeys);
    const stateAfter = Object.fromEntries(
      Object.entries(nextState).filter(([key]) => !deleted.has(key))
    );
    this.db
      .prepare("UPDATE sessions SET state_json = ?, saved_at = ? WHERE session_id = ?")
      .run(JSON.stringify(stateAfter), now, input.sessionId);

    return this.stateWriteReceipt(
      input,
      now,
      stateBefore,
      stateAfter,
      setEntries.map(([key]) => key),
      deleteKeys
    );
  }

  /**
   * Delete a session record. Returns true if a row was removed.
   */
  delete(sessionId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM sessions WHERE session_id = ?")
      .run(sessionId);
    return result.changes > 0;
  }

  /** Purge all sessions that have passed their expiry. Returns count deleted. */
  purgeExpired(): number {
    const now = this.clock.now().toISOString();
    const result = this.db
      .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?")
      .run(now);
    return result.changes;
  }

  private stateWriteReceipt(
    input: SessionStateWriteInput,
    writtenAt: string,
    stateBefore: JsonObject,
    stateAfter: JsonObject,
    setKeys: readonly string[],
    deletedKeys: readonly string[],
    issueCode?: SessionStateWriteIssueCode
  ): SessionStateWriteReceipt {
    const receipt: SessionStateWriteReceipt = {
      receiptType: "session_state_write",
      ok: issueCode === undefined,
      sessionId: input.sessionId,
      writtenAt,
      setKeys,
      deletedKeys,
      stateBefore,
      stateAfter
    };

    return withDefinedReceiptFields(receipt, {
      issueCode,
      reason: input.reason,
      traceId: input.traceId,
      turnId: input.turnId
    });
  }

  close(): void {
    this.db.close();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function hashSessionState(state: JsonObject): string {
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

function withDefinedReceiptFields(
  receipt: SessionStateWriteReceipt,
  fields: {
    readonly issueCode?: SessionStateWriteIssueCode | undefined;
    readonly reason?: string | undefined;
    readonly traceId?: string | undefined;
    readonly turnId?: string | undefined;
  }
): SessionStateWriteReceipt {
  const next: {
    receiptType: "session_state_write";
    ok: boolean;
    sessionId: string;
    writtenAt: string;
    setKeys: readonly string[];
    deletedKeys: readonly string[];
    stateBefore: JsonObject;
    stateAfter: JsonObject;
    issueCode?: SessionStateWriteIssueCode | undefined;
    reason?: string | undefined;
    traceId?: string | undefined;
    turnId?: string | undefined;
  } = { ...receipt };

  if (fields.issueCode !== undefined) next.issueCode = fields.issueCode;
  if (fields.reason !== undefined) next.reason = fields.reason;
  if (fields.traceId !== undefined) next.traceId = fields.traceId;
  if (fields.turnId !== undefined) next.turnId = fields.turnId;
  return next;
}

function openDatabase(path: string): DatabaseHandle {
  return new Database(path);
}

function runMigrations(db: DatabaseHandle): void {
  if (!existsSync(migrationsDir)) return;
  const files = readdirSync(migrationsDir)
    .filter(f => f.endsWith(".sql"))
    .sort();

  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    filename TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(
    (db.prepare("SELECT filename FROM _migrations").all() as { filename: string }[]).map(
      r => r.filename
    )
  );

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    db.exec(sql);
    db.prepare("INSERT INTO _migrations (filename, applied_at) VALUES (?, ?)").run(
      file,
      new Date().toISOString()
    );
  }
}

function rowToRecord(row: SessionRow): SessionRecord {
  return {
    sessionId: row.session_id,
    parentSessionId: row.parent_session_id,
    rootSessionId: row.root_session_id ?? row.session_id,
    lineageDepth: row.lineage_depth ?? 0,
    transcript: JSON.parse(row.transcript_json) as SessionTranscriptTurn[],
    state: JSON.parse(row.state_json) as JsonObject,
    tags: JSON.parse(row.tags_json) as string[],
    metadata: JSON.parse(row.metadata_json) as Record<string, string>,
    savedAt: row.saved_at,
    expiresAt: row.expires_at,
    turnCount: row.turn_count
  };
}
