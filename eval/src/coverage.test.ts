import { describe, expect, it } from "vitest";
import {
  computeGoldenCoverage,
  parseStateSchema,
  type GoldenCoverageReport,
  type StateSchemaDeclaration
} from "./coverage.js";
import type { GoldenCase, SoulMetadata } from "./types.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeSoul(overrides: Partial<SoulMetadata> = {}): SoulMetadata {
  const content =
    overrides.content ??
    `---
name: test-soul
version: 0.1.0
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report?: "{ passed: boolean, issues: string[] }"
refuses:
  - Proceeding without a draft.
---
# Test Soul
`;
  return {
    name: "test-soul",
    version: "0.1.0",
    soul_version: "test-soul@0.1.0",
    refuses: ["Proceeding without a draft."],
    content,
    path: "/fake/test-soul.md",
    ...overrides
  };
}

function makeGolden(
  id: string,
  replayOutput: string,
  mustInclude: string[] = []
): GoldenCase {
  return {
    id,
    input: "test input",
    expected_behavior: {
      summary: "The agent produces a result.",
      replay_output: replayOutput
    },
    criteria: [
      {
        name: "check",
        scorer: "hard_assertion",
        must_include: mustInclude
      }
    ],
    allowed_tools: [],
    refusal_expected: false,
    tags: []
  };
}

// ─── parseStateSchema ─────────────────────────────────────────────────────────

describe("parseStateSchema", () => {
  it("returns null for content without frontmatter", () => {
    expect(parseStateSchema("# No frontmatter")).toBeNull();
  });

  it("returns null for soul with no state_schema block", () => {
    const content = `---
name: simple
version: 0.1.0
refuses:
  - Nothing.
---
# Body
`;
    expect(parseStateSchema(content)).toBeNull();
  });

  it("parses required and optional keys", () => {
    const content = `---
name: test
version: 0.1.0
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report?: "{ passed: boolean }"
---
`;
    const schema = parseStateSchema(content) as StateSchemaDeclaration;
    expect(schema).not.toBeNull();
    expect(schema.fields).toHaveLength(3);

    const rf = schema.fields.find((f) => f.key === "research_findings");
    expect(rf).toBeDefined();
    expect(rf?.type).toBe("string[]");
    expect(rf?.optional).toBe(false);

    const draft = schema.fields.find((f) => f.key === "draft");
    expect(draft?.optional).toBe(false);

    const fcr = schema.fields.find((f) => f.key === "fact_check_report");
    expect(fcr?.optional).toBe(true);
    expect(fcr?.type).toBe("{ passed: boolean }");
  });

  it("returns null when state_schema block has no entries", () => {
    const content = `---
name: test
version: 0.1.0
state_schema:
other_key: value
---
`;
    // state_schema block is empty — another top-level key immediately follows
    expect(parseStateSchema(content)).toBeNull();
  });

  it("stops parsing state_schema when a new top-level key begins", () => {
    const content = `---
name: test
version: 0.1.0
state_schema:
  research_findings: string[]
other_key: value
---
`;
    const schema = parseStateSchema(content) as StateSchemaDeclaration;
    expect(schema?.fields).toHaveLength(1);
    expect(schema?.fields[0]?.key).toBe("research_findings");
  });
});

// ─── computeGoldenCoverage ────────────────────────────────────────────────────

describe("computeGoldenCoverage", () => {
  it("returns null for soul with no state_schema", () => {
    const soul = makeSoul({
      content: `---
name: simple
version: 0.1.0
refuses:
  - Nothing.
---
`
    });
    expect(computeGoldenCoverage(soul, [])).toBeNull();
  });

  it("reports 100% coverage when all required keys appear in goldens", () => {
    const soul = makeSoul();
    const goldens = [
      makeGolden(
        "g-001",
        "The agent populates research_findings from search results, then writes a draft."
      )
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    expect(report).not.toBeNull();
    expect(report.coverage_pct).toBe(100);
    expect(report.full_coverage).toBe(true);
    expect(report.uncovered_required).toHaveLength(0);
  });

  it("flags required key absent from all goldens", () => {
    const soul = makeSoul();
    // Golden only mentions research_findings — draft is absent
    const goldens = [
      makeGolden("g-001", "The agent populates research_findings from the search tool.")
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    expect(report.full_coverage).toBe(false);
    expect(report.uncovered_required).toContain("draft");
    expect(report.uncovered_required).not.toContain("research_findings");
  });

  it("optional key absence does not reduce coverage_pct", () => {
    const soul = makeSoul();
    const goldens = [
      makeGolden("g-001", "The agent writes research_findings and a draft.")
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    // fact_check_report is optional — not in goldens but full_coverage should still be true
    expect(report.full_coverage).toBe(true);
    expect(report.coverage_pct).toBe(100);
    expect(report.uncovered_optional).toContain("fact_check_report");
  });

  it("counts how many goldens cover each key", () => {
    const soul = makeSoul();
    const goldens = [
      makeGolden("g-001", "research_findings written."),
      makeGolden("g-002", "research_findings and draft written."),
      makeGolden("g-003", "draft written.")
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    const rf = report.keys.find((k) => k.key === "research_findings");
    const dr = report.keys.find((k) => k.key === "draft");
    expect(rf?.golden_count).toBe(2);
    expect(rf?.golden_ids).toContain("g-001");
    expect(rf?.golden_ids).toContain("g-002");
    expect(dr?.golden_count).toBe(2);
    expect(dr?.golden_ids).toContain("g-002");
    expect(dr?.golden_ids).toContain("g-003");
  });

  it("detects keys appearing in must_include criteria", () => {
    const soul = makeSoul();
    // replay_output doesn't mention draft, but must_include does
    const goldens = [
      makeGolden("g-001", "research_findings written.", ["draft"])
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    const dr = report.keys.find((k) => k.key === "draft");
    expect(dr?.covered).toBe(true);
  });

  it("does not partial-match key names (word boundary)", () => {
    const soul = makeSoul();
    // "drafts" should NOT match the key "draft"
    const goldens = [
      makeGolden("g-001", "research_findings written. The drafts are reviewed.")
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    const dr = report.keys.find((k) => k.key === "draft");
    expect(dr?.covered).toBe(false);
  });

  it("returns 100 coverage_pct when only optional keys exist", () => {
    const content = `---
name: opt-only
version: 0.1.0
state_schema:
  extra_info?: string
---
`;
    const soul = makeSoul({ content, name: "opt-only", soul_version: "opt-only@0.1.0" });
    const goldens = [makeGolden("g-001", "Agent responds with nothing relevant.")];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    // No required keys → 100%
    expect(report.coverage_pct).toBe(100);
    expect(report.full_coverage).toBe(true);
    expect(report.uncovered_optional).toContain("extra_info");
  });

  it("includes all keys in report with correct metadata", () => {
    const soul = makeSoul();
    const goldens = [
      makeGolden("g-001", "research_findings and draft are written; fact_check_report verified.")
    ];
    const report = computeGoldenCoverage(soul, goldens) as GoldenCoverageReport;
    expect(report.schema_key_count).toBe(3);
    expect(report.soul_name).toBe("test-soul");
    expect(report.covered_count).toBe(3);
    const rf = report.keys.find((k) => k.key === "research_findings");
    expect(rf?.type).toBe("string[]");
    expect(rf?.optional).toBe(false);
    const fcr = report.keys.find((k) => k.key === "fact_check_report");
    expect(fcr?.optional).toBe(true);
  });
});
