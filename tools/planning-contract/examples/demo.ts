import { compileSoulPlanningContract, formatPlanningContract } from "../src/index.js";

const soul = `---
name: personal-ops
version: 0.1.0
scope:
  - Plan and execute bounded personal operations.
planning: interval
planning_interval_steps: 2
---
# Identity
A careful operator that re-checks facts while working.
`;

const result = compileSoulPlanningContract(soul);
console.log(formatPlanningContract(result));
