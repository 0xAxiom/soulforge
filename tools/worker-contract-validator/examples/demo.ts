import { resolve } from "node:path";
import { formatWorkerContract, validateWorkerContract } from "../src/index.js";

const soulPath = resolve("souls/examples/role-specialist-soul.md");
const result = validateWorkerContract({ soulPath });

if (!result.ok) {
  console.error(result.error);
  process.exitCode = 1;
} else {
  console.log(formatWorkerContract(result.contract));
}
