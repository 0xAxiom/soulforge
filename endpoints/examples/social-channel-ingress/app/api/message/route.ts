export const runtime = "edge";

import { parseSocialContext } from "../../../src/context.js";
import { parseModelOutput } from "../../../src/reply.js";
import { buildSystemPrompt, buildUserMessage } from "../../../src/soul-prompt.js";

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = parseSocialContext(body);
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const { context } = parsed;
  const traceId = crypto.randomUUID();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY not configured" },
      { status: 500 }
    );
  }

  // Call Claude with the pre-assembled social context.
  // The system prompt injects user_facts and platform_constraints as Provider
  // context — no tool calls needed during the turn.
  let rawResponse: string;
  try {
    const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 512,
        system: buildSystemPrompt(context),
        messages: [{ role: "user", content: buildUserMessage(context) }],
      }),
    });

    if (!anthropicRes.ok) {
      const err = await anthropicRes.text();
      return Response.json(
        { error: `Model call failed: ${anthropicRes.status} ${err}` },
        { status: 502 }
      );
    }

    const data = await anthropicRes.json() as {
      content: Array<{ type: string; text: string }>;
    };
    rawResponse = data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
  } catch (err) {
    return Response.json(
      { error: `Model call error: ${String(err)}` },
      { status: 502 }
    );
  }

  const reply = parseModelOutput(rawResponse, context, traceId);
  return Response.json(reply);
}
