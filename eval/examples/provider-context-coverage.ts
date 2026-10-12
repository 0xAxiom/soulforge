import { compileInstructionContext, currentTimeProvider, requestFieldProvider, type ContextProvider } from "../../tools/provider-context/src/index.js";
import { scoreProviderContextCoverage } from "../score/provider-context-coverage.js";

const featureFlags: ContextProvider<Record<string, unknown>> = {
  name: "feature_flags",
  description: "Runtime feature gates for this turn",
  ttlMs: 30_000,
  resolve: ({ request }) => ({
    channel: request["platform"] ?? "unknown",
    allow_live_actions: false,
  }),
};

const compiled = await compileInstructionContext({
  now: new Date("2026-05-26T12:00:00.000Z"),
  request: { platform: "telegram", relationship: "operator" },
  staticInstructions: [
    { name: "identity", content: "You are a Base-native research agent." },
    { name: "voice", content: "Be direct and receipt-oriented." },
  ],
  providers: [
    currentTimeProvider(),
    requestFieldProvider("relationship", "relationship", "Caller relationship for this turn"),
    featureFlags,
  ],
});

const report = scoreProviderContextCoverage(compiled, {
  expectedProviderNames: ["current_time", "feature_flags", "relationship"],
  forbiddenStaticSubstrings: ["2026-05-26T12:00:00.000Z", "operator", "telegram"],
});

console.log(JSON.stringify(report, null, 2));
