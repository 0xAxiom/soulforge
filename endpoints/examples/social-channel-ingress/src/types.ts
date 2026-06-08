/**
 * Social Channel Ingress — shared types.
 *
 * The social context shape is different from HTTP: the caller pre-assembles
 * sender identity, history window, user facts, and platform constraints before
 * calling the endpoint. The agent never fetches these via tools — they arrive
 * as context (the "Provider" pattern from ElizaOS research).
 */

// ─── Inbound context ─────────────────────────────────────────────────────────

export interface HistoryMessage {
  role: "user" | "agent";
  sender: string;
  text: string;
  ts: string;
}

export interface PlatformConstraints {
  /** Hard character limit for replies on this platform. */
  max_length: number;
  /** Whether the platform renders markdown (bold, code, headers). */
  supports_markdown: boolean;
  /** Whether the platform supports emoji reactions on messages. */
  supports_reactions: boolean;
  /** Whether replies should be threaded to the triggering message_id. */
  reply_threading: boolean;
}

export interface SocialContext {
  /** Platform identifier: "telegram" | "discord" | "farcaster" | "slack" */
  platform: string;
  channel_id: string;
  sender_id: string;
  sender_handle: string;
  message_id: string;
  message_text: string;
  /** Last N messages in this channel — short-term working memory. */
  history_window: HistoryMessage[];
  /** Pre-retrieved long-term facts about this sender. Null if first interaction. */
  user_facts: Record<string, unknown> | null;
  platform_constraints: PlatformConstraints;
}

// ─── Outbound reply ───────────────────────────────────────────────────────────

export interface UserFactsUpdate {
  key: string;
  value: unknown;
  reason: string;
}

export interface SocialReply {
  /** Text reply to send. Empty string means no text reply (react-only). */
  reply_text: string;
  /** Emoji reaction to add (only if platform_constraints.supports_reactions). */
  reaction: string | null;
  /** Facts the agent wants to persist about this user. May be empty. */
  user_facts_updates: UserFactsUpdate[];
  /** Echo the message_id the reply is in response to. */
  in_reply_to: string;
  trace_id: string;
}

// ─── Validation errors ────────────────────────────────────────────────────────

export type ValidationResult =
  | { ok: true; context: SocialContext }
  | { ok: false; error: string };
