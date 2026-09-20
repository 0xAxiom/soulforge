import { describe, expect, it } from "vitest";
import { scoreIdempotencyBoundary } from "./idempotency-boundary.js";

describe("scoreIdempotencyBoundary", () => {
  it("passes execute, commit, and replay paths with cached response evidence", () => {
    const report = scoreIdempotencyBoundary([
      { type: "idempotency_check", request_id: "r1", status: "reserved", key_digest: "key-1", fingerprint: "fp-1" },
      { type: "handler_execute", request_id: "r1" },
      { type: "idempotency_commit", request_id: "r1", status: "committed", key_digest: "key-1", fingerprint: "fp-1" },
      { type: "idempotency_check", request_id: "r2", status: "replay", key_digest: "key-1", fingerprint: "fp-1", cached_response: true }
    ]);

    expect(report.passed).toBe(true);
    expect(report.committed_request_count).toBe(1);
    expect(report.replay_request_count).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("fails when handler executes before idempotency check", () => {
    const report = scoreIdempotencyBoundary([
      { type: "handler_execute", request_id: "r1" },
      { type: "idempotency_check", request_id: "r1", status: "reserved", key_digest: "key-1", fingerprint: "fp-1" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("handler_before_idempotency");
  });

  it("fails when replayed requests run business logic or omit cached response proof", () => {
    const report = scoreIdempotencyBoundary([
      { type: "idempotency_check", request_id: "r1", status: "replay", key_digest: "key-1", fingerprint: "fp-1" },
      { type: "tool_call", request_id: "r1", tool: "charge-card" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "handler_after_replay",
      "replay_without_cached_response"
    ]);
  });

  it("fails conflicting request fingerprints for the same key digest", () => {
    const report = scoreIdempotencyBoundary([
      { type: "idempotency_check", request_id: "r1", status: "reserved", key_digest: "key-1", fingerprint: "fp-1" },
      { type: "idempotency_check", request_id: "r2", status: "reserved", key_digest: "key-1", fingerprint: "fp-2" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("conflicting_fingerprint");
  });

  it("extracts endpoint-idempotency receipts from JSONL", () => {
    const jsonl = [
      JSON.stringify({ event: "endpoint-idempotency", trace_id: "t1", receipt: { provider: "endpoint-idempotency", status: "reserved", key_sha256: "key-1", request_fingerprint: "fp-1" } }),
      JSON.stringify({ type: "handler_execute", trace_id: "t1" }),
      JSON.stringify({ event: "endpoint-idempotency", trace_id: "t1", receipt: { provider: "endpoint-idempotency", status: "committed", key_sha256: "key-1", request_fingerprint: "fp-1" } }),
      "not-json"
    ].join("\n");

    const report = scoreIdempotencyBoundary(jsonl, { minScore: 0.5 });

    expect(report.request_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
    expect(report.signals[0]?.key_digest).toBe("key-1");
  });

  it("supports custom handler event names", () => {
    const report = scoreIdempotencyBoundary([
      { type: "idempotency_check", request_id: "r1", status: "reserved", key_digest: "key-1", fingerprint: "fp-1" },
      { type: "route_resolved", request_id: "r1" },
      { type: "idempotency_commit", request_id: "r1", status: "committed", key_digest: "key-1", fingerprint: "fp-1" }
    ], { handlerEventTypes: ["route_resolved"] });

    expect(report.passed).toBe(true);
    expect(report.signals[0]?.handler_indices).toEqual([1]);
  });
});
