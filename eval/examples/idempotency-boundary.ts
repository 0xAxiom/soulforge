import { scoreIdempotencyBoundary } from "../score/idempotency-boundary.js";

const trace = [
  { type: "idempotency_check", request_id: "charge-1", status: "reserved", key_digest: "idem-sha-1", fingerprint: "body-sha-1" },
  { type: "handler_execute", request_id: "charge-1", tool: "x402-charge" },
  { type: "idempotency_commit", request_id: "charge-1", status: "committed", key_digest: "idem-sha-1", fingerprint: "body-sha-1" },
  { type: "idempotency_check", request_id: "charge-1-retry", status: "replay", key_digest: "idem-sha-1", fingerprint: "body-sha-1", cached_response: true }
];

const report = scoreIdempotencyBoundary(trace);
console.log(JSON.stringify(report, null, 2));
