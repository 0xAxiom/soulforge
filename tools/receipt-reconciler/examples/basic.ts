import { reconcileReceipts } from "../src/index.js";

const report = reconcileReceipts([
  { kind: "tool_call", name: "swap", receipt_id: "swap-1", ok: true },
  { kind: "receipt", name: "swap.receipt", receipt_id: "swap-1", ok: true },
  { kind: "tool_call", name: "stake", receipt_id: "stake-1", ok: true },
]);

console.log(JSON.stringify(report, null, 2));
