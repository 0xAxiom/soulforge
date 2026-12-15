import { parseStateSchemaFromMarkdown } from "../../tools/state-schema-validator/src/index.js";
import { scoreStateSchemaCompatibility } from "../score/state-schema-compatibility.js";

const before = parseStateSchemaFromMarkdown(`---
name: research-agent
state_schema:
  findings: string[]
  draft: string
---`);
const after = parseStateSchemaFromMarkdown(`---
name: research-agent
state_schema:
  findings: string[]
  draft: string
  reviewer?: string
---`);

const report = scoreStateSchemaCompatibility(before, after);
console.log(JSON.stringify(report, null, 2));
