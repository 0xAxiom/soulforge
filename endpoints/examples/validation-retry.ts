import { z } from "zod";
import { runValidatedEndpointHandler } from "../src/index.js";

const OutputSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(z.string()).min(1),
});

const result = await runValidatedEndpointHandler(
  { question: "What is SoulForge?" },
  ({ attempt, feedback }) => {
    if (attempt === 1) {
      return { answer: "SoulForge is a repository of agent primitives." };
    }

    return {
      answer: `Retried after schema feedback: ${feedback?.slice(0, 54) ?? "none"}`,
      citations: ["README.md", "research/2026-05-24-magentic.md"],
    };
  },
  { outputSchema: OutputSchema, maxAttempts: 2, traceId: "demo-validation-retry" }
);

console.log(JSON.stringify(result, null, 2));
