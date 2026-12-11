import { describe, expect, it } from "vitest";
import { executeWithWallet, type WalletExecutionRequest, type WalletProvider } from "./index.js";

describe("executeWithWallet", () => {
  const wallet: WalletProvider = {
    address: "0x1111111111111111111111111111111111111111",
    network: "base",
    execute: ({ action, input }) => Promise.resolve({ action, input, txHash: "0xabc" }),
  };

  it("returns a dry-run receipt without invoking the wallet", async () => {
    let calls = 0;
    const guardedWallet: WalletProvider = {
      ...wallet,
      execute: (request: WalletExecutionRequest) => {
        calls += 1;
        return wallet.execute(request);
      },
    };

    const result = await executeWithWallet({
      wallet: guardedWallet,
      network: "8453",
      action: "transfer",
      input: { amount: "1" },
      dryRun: true,
    });

    expect(calls).toBe(0);
    expect(result).toEqual({
      executed: false,
      receipt: {
        status: "dry-run",
        action: "transfer",
        wallet: guardedWallet.address,
        network: "base",
      },
    });
  });

  it("rejects a wallet on the wrong network before execution", async () => {
    await expect(
      executeWithWallet({
        wallet: { ...wallet, network: "base-sepolia" },
        network: "base",
        action: "transfer",
        input: { amount: "1" },
        dryRun: false,
      })
    ).rejects.toThrow('Wallet network "base-sepolia" does not match requested network "base"');
  });

  it("executes with an explicitly supplied wallet and returns a receipt", async () => {
    const result = await executeWithWallet({
      wallet,
      network: "eip155:8453",
      action: "transfer",
      input: { amount: "1" },
      dryRun: false,
    });

    expect(result).toEqual({
      executed: true,
      value: { action: "transfer", input: { amount: "1" }, txHash: "0xabc" },
      receipt: {
        status: "executed",
        action: "transfer",
        wallet: wallet.address,
        network: "base",
      },
    });
  });
});
