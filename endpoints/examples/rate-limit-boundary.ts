/**
 * Demo: fail-closed endpoint rate limit before handler execution.
 *
 * Run:
 *   npx tsx endpoints/examples/rate-limit-boundary.ts
 */

import { MemoryRateLimitStore, checkRateLimit } from "../src/index.js";

const store = new MemoryRateLimitStore();
const route = "/api/inspect";
const subjectId = "agent:normie-client";
const now = new Date("2026-07-27T12:00:00.000Z");

for (let attempt = 1; attempt <= 3; attempt += 1) {
  const result = checkRateLimit({
    store,
    route,
    subjectId,
    limit: 2,
    windowMs: 60_000,
    now,
    traceId: `trace-rate-limit-${String(attempt)}`,
  });

  if (!result.ok) {
    console.log(JSON.stringify({ attempt, status: result.status, code: result.code, headers: result.headers, receipt: result.receipt }, null, 2));
    continue;
  }

  console.log(JSON.stringify({ attempt, status: 200, headers: result.headers, receipt: result.receipt }, null, 2));
}
