export const runtime = "edge";

export function GET(): Response {
  const manifest = {
    name: "social-channel-ingress",
    version: "0.1.0",
    description:
      "Handles inbound social channel messages (Telegram, Discord, Farcaster, Slack). " +
      "Accepts pre-assembled context: sender identity, history window, user facts, and " +
      "platform constraints. Returns a structured reply with optional reaction and " +
      "user fact updates. Demonstrates the Provider pattern: context is injected before " +
      "the model call, not fetched via tools during the turn.",
    routes: [
      {
        path: "/api/message",
        method: "POST",
        auth: "none",
        description: "Handle one inbound social message",
      },
      {
        path: "/api/manifest",
        method: "GET",
        auth: "none",
        description: "This manifest",
      },
    ],
    soul: "souls/examples/social-channel-soul.md",
    patterns: ["provider-context", "platform-constraints", "user-memory-update"],
  };

  return Response.json(manifest);
}
