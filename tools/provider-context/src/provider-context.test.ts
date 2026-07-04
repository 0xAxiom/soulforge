import { describe, expect, it } from "vitest";
import {
  buildProviderContext,
  currentTimeProvider,
  formatProviderContext,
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
});
