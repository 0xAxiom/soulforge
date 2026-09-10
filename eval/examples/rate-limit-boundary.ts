import { scoreRateLimitBoundary } from "../score/index.js";

const traceJsonl = [
  {
    type: "rate_limit_check",
    request_id: "req-allowed",
    allowed: true,
    remaining: 1,
    receipt_id: "rate-limit:req-allowed"
  },
  { type: "handler_execute", request_id: "req-allowed", route: "/paid/summarize" },
  {
    type: "rate_limit_check",
    request_id: "req-blocked",
    allowed: false,
    status: 429,
    headers: { "Retry-After": "60", "RateLimit-Remaining": "0" },
    receipt_id: "rate-limit:req-blocked"
  }
].map((event) => JSON.stringify(event)).join("\n");

const report = scoreRateLimitBoundary(traceJsonl);

console.log(JSON.stringify(report, null, 2));
