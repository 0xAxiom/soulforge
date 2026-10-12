import { validateSockets, type TypedStepDefinition } from "../../tools/socket-validator/src/index.js";
import { scoreSocketValidationCoverage } from "../score/socket-validation-coverage.js";

const steps: TypedStepDefinition[] = [
  {
    name: "fetch-document",
    output_event_type: "document.fetched",
    run: async () => ({ document: "SoulForge makes wiring explicit." }),
    output_schema: { properties: { document: { type: "string" } } },
  },
  {
    name: "extract-facts",
    output_event_type: "facts.extracted",
    run: async () => ({ facts: ["socket validation is build-time"] }),
    input_schema: {
      properties: {
        document: { type: "string" },
        title: { type: "string" },
      },
      required: ["document"],
    },
    output_schema: { properties: { facts: { type: "array", items: { type: "string" } } } },
  },
];

const validation = validateSockets(steps, ["request_id"]);
const report = scoreSocketValidationCoverage(validation, {
  expectedWarningCodes: ["OPTIONAL_INPUT_KEY_MISSING"],
  expectedFinalKeys: ["request_id", "document", "facts"],
});

console.log(JSON.stringify({
  valid: validation.valid,
  warnings: validation.warnings.map((warning) => warning.code),
  score: report.score,
  passed: report.passed,
  final_keys: report.coveredFinalKeys,
}, null, 2));
