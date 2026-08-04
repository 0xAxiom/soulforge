import { describe, expect, it } from "vitest";
import {
  buildProviderContext,
  compileInstructionContext,
  currentTimeProvider,
  formatProviderContext,
  formatStaticInstructions,
  requestFieldProvider,
} from "./index.js";

describe("provider-context", () => {
  it("resolves deterministic provider prompt blocks", async () => {
    const result = await buildProviderContext({
      now: new Date("2026-07-04T14:00:00.000Z"),
      request: { user_id: "melted", platform: "telegram" },
      providers: [
        currentTimeProvider(),
        requestFieldProvider("platform", "platform", "Inbound channel"),
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.context).toHaveLength(2);
    expect(result.prompt).toContain("current_time: 2026-07-04T14:00:00.000Z");
    expect(result.prompt).toContain("platform: telegram");
  });

  it("fails closed on missing requirements without throwing", async () => {
    const result = await buildProviderContext({
      providers: [requestFieldProvider("relationship", "relationship")],
      request: {},
    });

    expect(result.ok).toBe(false);
    expect(result.context).toHaveLength(0);
    expect(result.issues).toEqual([
      expect.objectContaining({
        provider: "relationship",
        code: "missing_requirement",
      }),
    ]);
  });

  it("formats providers in stable name order", () => {
    const prompt = formatProviderContext([
      { name: "zeta", description: "last", value: true },
      { name: "alpha", description: "first", value: ["one", "two"] },
    ]);

    expect(prompt.indexOf("alpha")).toBeLessThan(prompt.indexOf("zeta"));
    expect(prompt).toContain('alpha: ["one","two"]');
  });

  it("compiles static instructions before dynamic provider context", async () => {
    const result = await compileInstructionContext({
      now: new Date("2026-07-04T14:00:00.000Z"),
      request: { relationship: "operator" },
      staticInstructions: [
        { name: "voice", content: "Direct, dry, no neon." },
        { name: "identity", content: "You are a Base-native research agent." },
      ],
      providers: [requestFieldProvider("relationship", "relationship", "Caller relationship")],
    });

    expect(result.providerContext.ok).toBe(true);
    expect(result.staticPrompt).toContain("identity:");
    expect(result.staticPrompt.indexOf("identity")).toBeLessThan(result.staticPrompt.indexOf("voice"));
    expect(result.prompt.indexOf("Static instructions")).toBeLessThan(result.prompt.indexOf("Dynamic instructions"));
    expect(result.dynamicPrompt).toContain("relationship: operator");
  });

  it("omits empty static instructions while keeping an explicit none marker", () => {
    const prompt = formatStaticInstructions([
      { name: "empty", content: "   " },
      { name: "", content: "missing name" },
    ]);

    expect(prompt).toContain("(none)");
    expect(prompt).not.toContain("missing name");
  });
});
