/**
 * Social context parser and validator.
 *
 * Validates the inbound payload against the SocialContext shape.
 * Returns a typed object on success or a human-readable error on failure.
 */

import type { SocialContext, ValidationResult } from "./types.js";

export function parseSocialContext(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }

  const b = body as Record<string, unknown>;

  const requiredStrings = [
    "platform",
    "channel_id",
    "sender_id",
    "sender_handle",
    "message_id",
    "message_text",
  ] as const;

  for (const key of requiredStrings) {
    if (typeof b[key] !== "string" || b[key] === "") {
      return { ok: false, error: `Missing or empty required field: ${key}` };
    }
  }

  if (!Array.isArray(b.history_window)) {
    return { ok: false, error: "history_window must be an array" };
  }

  for (let i = 0; i < (b.history_window as unknown[]).length; i++) {
    const msg = (b.history_window as unknown[])[i];
    if (typeof msg !== "object" || msg === null) {
      return { ok: false, error: `history_window[${i}] must be an object` };
    }
    const m = msg as Record<string, unknown>;
    if (m.role !== "user" && m.role !== "agent") {
      return { ok: false, error: `history_window[${i}].role must be "user" or "agent"` };
    }
    if (typeof m.text !== "string") {
      return { ok: false, error: `history_window[${i}].text must be a string` };
    }
  }

  if (
    b.user_facts !== null &&
    (typeof b.user_facts !== "object" || Array.isArray(b.user_facts))
  ) {
    return { ok: false, error: "user_facts must be an object or null" };
  }

  const pc = b.platform_constraints as Record<string, unknown> | undefined;
  if (typeof pc !== "object" || pc === null) {
    return { ok: false, error: "platform_constraints must be an object" };
  }
  if (typeof pc.max_length !== "number" || pc.max_length < 1) {
    return { ok: false, error: "platform_constraints.max_length must be a positive number" };
  }
  if (typeof pc.supports_markdown !== "boolean") {
    return { ok: false, error: "platform_constraints.supports_markdown must be a boolean" };
  }
  if (typeof pc.supports_reactions !== "boolean") {
    return { ok: false, error: "platform_constraints.supports_reactions must be a boolean" };
  }
  if (typeof pc.reply_threading !== "boolean") {
    return { ok: false, error: "platform_constraints.reply_threading must be a boolean" };
  }

  return { ok: true, context: b as unknown as SocialContext };
}
