import { scoreActionFormat } from "../score/action-format.js";
import type { SoulMetadata } from "../src/types.js";

const codeSoul: SoulMetadata = {
  name: "code-action-agent",
  version: "0.1.0",
  soul_version: "code-action-agent@0.1.0",
  refuses: [],
  path: "souls/examples/code-action-agent.md",
  content: [
    "---",
    "name: code-action-agent",
    "action_format: code",
    "---",
    "# Identity",
    "Use code-shaped tool actions when composing tools."
  ].join("\n")
};

const report = scoreActionFormat(
  codeSoul,
  "```python\nprofile = wallet_profiler(address='0x0000000000000000000000000000000000000000')\nprint(profile.summary)\n```"
);

console.log(JSON.stringify(report, null, 2));
