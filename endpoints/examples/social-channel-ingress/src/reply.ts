/**
 * Parses the raw model response into a structured SocialReply.
 * Applies platform_constraints to enforce reply length and strip markdown
 * when the platform doesn't support it.
 */

import type { SocialContext, SocialReply, UserFactsUpdate } from "./types.js";

interface RawModelOutput {
  reply_text?: unknown;
  reaction?: unknown;
  user_facts_updates?: unknown;
}

export function parseModelOutput(
  raw: string,
  ctx: SocialContext,
  traceId: string
): SocialReply {
  let parsed: RawModelOutput = {};

  // Extract JSON from the response (model may include prose before/after)
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      parsed = JSON.parse(jsonMatch[0]) as RawModelOutput;
    } catch {
      // Fallback: treat entire response as reply_text
      parsed = { reply_text: raw };
    }
  } else {
    parsed = { reply_text: raw };
  }

  let replyText = typeof parsed.reply_text === "string" ? parsed.reply_text : "";

  // Strip markdown if platform doesn't support it
  if (!ctx.platform_constraints.supports_markdown) {
    replyText = stripMarkdown(replyText);
  }

  // Enforce max_length
  if (replyText.length > ctx.platform_constraints.max_length) {
    replyText = replyText.slice(0, ctx.platform_constraints.max_length - 3) + "...";
  }

  // Reaction: only carry through if supported by platform
  const rawReaction = typeof parsed.reaction === "string" ? parsed.reaction : null;
  const reaction =
    ctx.platform_constraints.supports_reactions && rawReaction ? rawReaction : null;

  // User facts updates: validate shape
  const rawUpdates = Array.isArray(parsed.user_facts_updates) ? parsed.user_facts_updates : [];
  const userFactsUpdates: UserFactsUpdate[] = rawUpdates
    .filter(
      (u): u is { key: string; value: unknown; reason: string } =>
        typeof (u as Record<string, unknown>).key === "string" &&
        typeof (u as Record<string, unknown>).reason === "string"
    )
    .map((u) => ({ key: u.key, value: u.value, reason: u.reason }));

  return {
    reply_text: replyText,
    reaction,
    user_facts_updates: userFactsUpdates,
    in_reply_to: ctx.message_id,
    trace_id: traceId,
  };
}

// Minimal markdown stripper: removes common markdown syntax
function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/`(.+?)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[(.+?)\]\(.+?\)/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .trim();
}
