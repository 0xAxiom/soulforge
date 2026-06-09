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

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import type { Database as DatabaseHandle } from "better-sqlite3";
import type { Clock, JsonObject } from "./types.js";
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
  readonly transcript: readonly SessionTranscriptTurn[];
  readonly state: JsonObject;
  readonly tags: readonly string[];
  readonly metadata: Record<string, string>;
  readonly savedAt: string;
  readonly expiresAt: string | null;
  readonly turnCount: number;
}

export interface ListSessionsInput {
  readonly tag?: string | undefined;
  readonly limit?: number | undefined;
  readonly includeExpired?: boolean | undefined;
}

// ─── Internal row shape ───────────────────────────────────────────────────────

interface SessionRow {
  readonly session_id: string;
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
    const expiresAt =
      input.ttlMs === undefined
        ? null
        : new Date(this.clock.now().getTime() + input.ttlMs).toISOString();

    this.db
      .prepare(
        `INSERT INTO sessions
           (session_id, transcript_json, state_json, tags_json, metadata_json,
            saved_at, expires_at, turn_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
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
    if (conditions.length > 0) {
      query += " WHERE " + conditions.join(" AND ");
    }

    query += " ORDER BY saved_at DESC LIMIT ?";
    params.push(limit);

    const rows = this.db.prepare(query).all(...params) as SessionRow[];

    const results = rows.map(rowToRecord);

    if (tag === undefined) return results;

    return results.filter(r => r.tags.includes(tag));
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

  close(): void {
    this.db.close();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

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
    transcript: JSON.parse(row.transcript_json) as SessionTranscriptTurn[],
    state: JSON.parse(row.state_json) as JsonObject,
    tags: JSON.parse(row.tags_json) as string[],
    metadata: JSON.parse(row.metadata_json) as Record<string, string>,
    savedAt: row.saved_at,
    expiresAt: row.expires_at,
    turnCount: row.turn_count
  };
}
