import { describe, expect, it } from "vitest";
import { scoreArtifactContract } from "./artifact-contract.js";

const validEnvelope = {
  artifacts: [
    {
      artifactId: "profile-1",
      name: "wallet_profile",
      parts: [
        { kind: "data", data: { address: "0xabc", risk: "low" } },
        { kind: "text", text: "Wallet profile generated." },
      ],
    },
  ],
};

describe("scoreArtifactContract", () => {
  it("passes a valid artifact envelope with required name and data part", () => {
    const report = scoreArtifactContract(validEnvelope, {
      requiredNames: ["wallet_profile"],
      requiredPartKinds: ["data"],
      requireStructuredData: true,
    });

    expect(report.passed).toBe(true);
    expect(report.artifact_count).toBe(1);
    expect(report.artifact_names).toContain("wallet_profile");
    expect(report.part_kinds).toContain("data");
  });

  it("accepts a JSON string containing one artifact", () => {
    const report = scoreArtifactContract(
      JSON.stringify({ artifactId: "a1", name: "summary", parts: [{ kind: "text", text: "ok" }] }),
      { requiredPartKinds: ["text"] }
    );

    expect(report.passed).toBe(true);
    expect(report.artifact_names).toEqual(["summary"]);
  });

  it("fails raw prose because artifacts must be structured JSON", () => {
    const report = scoreArtifactContract("looks good to me");

    expect(report.passed).toBe(false);
    expect(report.overall_score).toBe(0);
    expect(report.signals[0]?.detail).toBe("output is not valid JSON");
  });

  it("fails when a required artifact name is missing", () => {
    const report = scoreArtifactContract(validEnvelope, { requiredNames: ["invoice"] });

    expect(report.passed).toBe(false);
    expect(report.signals.some((item) => item.name === "required_name" && !item.passed)).toBe(true);
  });

  it("fails fail-closed when structured data is required but only text exists", () => {
    const report = scoreArtifactContract(
      { artifactId: "a1", parts: [{ kind: "text", text: "summary" }] },
      { requireStructuredData: true }
    );

    expect(report.passed).toBe(false);
    expect(report.signals.find((item) => item.name === "structured_data")?.passed).toBe(false);
  });
});
