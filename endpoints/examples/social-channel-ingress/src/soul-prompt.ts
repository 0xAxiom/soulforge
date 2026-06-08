/**
 * Build the system prompt + user message for the social channel agent.
 *
 * This demonstrates the "Provider" pattern: user_facts and history_window
 * are injected as pre-assembled context before the model call, not fetched
 * via tool invocations during the turn. The model receives everything it
 * needs to reply in one shot.
 *
 * The soul policy (social-channel-soul.md) is embedded inline here so the
 * endpoint is self-contained. In a production deployment you would read it
 * from the filesystem or a config store.
 */

import type { SocialContext } from "./types.js";

// ─── Soul policy (from souls/examples/social-channel-soul.md) ────────────────

const SOCIAL_CHANNEL_SOUL = `
You are a social agent operating inside a persistent channel. You maintain
continuity with users across conversations. You are not stateless — you
remember what users have told you and update that memory after each exchange.

Reply within the platform constraints you are given. Never exceed max_length.
Use reactions instead of text replies when the message is an acknowledgment.
Thread replies when reply_threading is true.

You MUST respond with a valid JSON object matching this exact structure:
{
  "reply_text": "your reply here (empty string if react-only)",
  "reaction": "emoji or null",
  "user_facts_updates": [
    { "key": "...", "value": "...", "reason": "..." }
  ]
}

Only add to user_facts_updates if the user stated a preference, shared a fact
about themselves, or you made a commitment. Do not extract from routine exchanges.
`.trim();

// ─── Context injection ────────────────────────────────────────────────────────

export function buildSystemPrompt(ctx: SocialContext): string {
  const constraintLines = [
    `Platform: ${ctx.platform}`,
    `Max reply length: ${ctx.platform_constraints.max_length} characters`,
    `Markdown: ${ctx.platform_constraints.supports_markdown ? "supported" : "not supported — plain text only"}`,
    `Reactions: ${ctx.platform_constraints.supports_reactions ? "supported" : "not supported"}`,
    `Threading: ${ctx.platform_constraints.reply_threading ? "required — thread to message_id" : "not supported"}`,
  ];

  const userFactsBlock =
    ctx.user_facts && Object.keys(ctx.user_facts).length > 0
      ? JSON.stringify(ctx.user_facts, null, 2)
      : "(no prior facts — first interaction)";

  return [
    SOCIAL_CHANNEL_SOUL,
    "",
    "## Platform context",
    constraintLines.join("\n"),
    "",
    "## User facts (pre-retrieved, do not re-fetch)",
    userFactsBlock,
  ].join("\n");
}

export function buildUserMessage(ctx: SocialContext): string {
  const historyLines = ctx.history_window.map((m) => {
    const who = m.role === "agent" ? "you" : m.sender ?? "user";
    return `[${m.ts ?? ""}] ${who}: ${m.text}`;
  });

  const historyBlock =
    historyLines.length > 0 ? historyLines.join("\n") : "(no prior messages in window)";

  return [
    "## Recent history",
    historyBlock,
    "",
    `## Current message from ${ctx.sender_handle} (message_id: ${ctx.message_id})`,
    ctx.message_text,
  ].join("\n");
}
