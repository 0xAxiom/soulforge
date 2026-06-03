/**
 * SoulForge endpoint manifest for the A2A Wallet Analyst.
 *
 * This is the single source of truth for what routes exist, what auth they
 * require, and what they do. The Agent Card at GET /.well-known/agent.json
 * is derived from this manifest automatically.
 */

export const MANIFEST = {
  name: "A2A Wallet Analyst",
  version: "0.1.0",
  description:
    "Analyzes a Base wallet address and returns a structured profile: ETH balance, transaction count, activity tier, and a one-sentence summary. Callable by any A2A-compatible agent.",
  routes: [
    {
      path: "/api/a2a",
      method: "POST" as const,
      auth: "free" as const,
      description:
        "A2A JSON-RPC endpoint. Send message/send with a wallet address in the text to receive a WalletProfile artifact.",
      input_schema: {
        type: "object",
        properties: {
          jsonrpc: { type: "string", enum: ["2.0"] },
          method: { type: "string", enum: ["message/send"] },
          params: {
            type: "object",
            properties: {
              message: {
                type: "object",
                properties: {
                  parts: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        kind: { type: "string", enum: ["text"] },
                        text: { type: "string", description: "Include a 0x wallet address" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      output_schema: {
        type: "object",
        properties: {
          jsonrpc: { type: "string" },
          result: {
            type: "object",
            properties: {
              id: { type: "string" },
              status: { type: "object" },
              artifacts: { type: "array" },
            },
          },
        },
      },
      side_effects: [],
      emits_observability: ["latency", "error"] as const,
      replay: {
        deterministic: false,
        receipt_required: false,
        notes: "Live RPC call; replay with a fixed block height for determinism",
      },
    },
    {
      path: "/api/manifest",
      method: "GET" as const,
      auth: "free" as const,
      description: "SoulForge endpoint manifest — free discovery route.",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      side_effects: [],
      emits_observability: [] as const,
      replay: { deterministic: true, receipt_required: false, notes: "Static" },
    },
  ],
  publisher: {
    name: "SoulForge",
    url: "https://github.com/0xAxiom/soulforge",
  },
} as const;
