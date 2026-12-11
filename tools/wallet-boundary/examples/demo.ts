import { executeWithWallet } from "../src/index.js";

const result = await executeWithWallet({
  wallet: {
    address: "0x1111111111111111111111111111111111111111",
    network: "base",
    execute: ({ action, input }) => Promise.resolve({ action, input, txHash: "0xexample" }),
  },
  network: "8453",
  action: "transfer",
  input: { recipient: "0x2222222222222222222222222222222222222222", amount: "1" },
});

console.log(JSON.stringify(result, null, 2));
