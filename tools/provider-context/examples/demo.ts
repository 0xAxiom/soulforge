import {
  compileInstructionContext,
  currentTimeProvider,
  requestFieldProvider,
  type ContextProvider,
} from "../src/index.js";

const featureFlagsProvider: ContextProvider<Record<string, unknown>> = {
  name: "feature_flags",
  description: "Runtime flags computed before the model call",
  ttlMs: 30_000,
  resolve: ({ request }) => ({
    channel: request["platform"] ?? "unknown",
    allow_live_actions: false,
  }),
};

const result = await compileInstructionContext({
  now: new Date("2026-07-04T14:00:00.000Z"),
  request: { platform: "telegram", relationship: "operator" },
  staticInstructions: [
    { name: "identity", content: "You are a Base-native research agent." },
    { name: "voice", content: "Be direct, receipt-oriented, and avoid stale runtime facts." },
  ],
  providers: [
    currentTimeProvider(),
    requestFieldProvider("relationship", "relationship", "Relationship to the caller"),
    featureFlagsProvider,
  ],
});

console.log(JSON.stringify({ ok: result.providerContext.ok, issues: result.providerContext.issues }, null, 2));
console.log("\n" + result.prompt);
