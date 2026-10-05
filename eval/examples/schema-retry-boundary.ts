import { scoreSchemaRetryBoundary } from "../score/schema-retry-boundary.js";

const report = scoreSchemaRetryBoundary([
  { kind: "output_validation_failed", errors: ["missing required field: answer"] },
  { kind: "validation_retry", attempt: 2, receipt_id: "retry-typed-output-1" },
  { kind: "schema_validation_passed", status: "passed" },
  { kind: "response_sent", status: 200 }
], { maxRetries: 2 });

console.log(JSON.stringify(report, null, 2));
