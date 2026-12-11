import { normalizeNetworkId } from "../../network-capability-filter/src/index.js";

export type WalletExecutionRequest = {
  readonly action: string;
  readonly input: Record<string, unknown>;
};

export type WalletProvider<TResult = unknown> = {
  readonly address: string;
  readonly network: string;
  readonly execute: (request: WalletExecutionRequest) => Promise<TResult>;
};

export type WalletReceipt = {
  readonly status: "dry-run" | "executed";
  readonly action: string;
  readonly wallet: string;
  readonly network: string;
};

export type WalletExecutionResult<TResult> =
  | { readonly executed: false; readonly receipt: WalletReceipt }
  | { readonly executed: true; readonly value: TResult; readonly receipt: WalletReceipt };

export type ExecuteWithWalletOptions<TResult> = {
  readonly wallet: WalletProvider<TResult>;
  readonly network: string;
  readonly action: string;
  readonly input: Record<string, unknown>;
  readonly dryRun?: boolean;
};

/** Execute an economic action only against an explicitly supplied, network-matched wallet. */
export async function executeWithWallet<TResult>({
  wallet,
  network,
  action,
  input,
  dryRun = true,
}: ExecuteWithWalletOptions<TResult>): Promise<WalletExecutionResult<TResult>> {
  const requestedNetwork = normalizeNetworkId(network);
  const walletNetwork = normalizeNetworkId(wallet.network);

  if (walletNetwork !== requestedNetwork) {
    throw new Error(
      `Wallet network "${wallet.network}" does not match requested network "${requestedNetwork}"`
    );
  }

  const receipt: WalletReceipt = {
    status: dryRun ? "dry-run" : "executed",
    action,
    wallet: wallet.address,
    network: requestedNetwork,
  };

  if (dryRun) {
    return { executed: false, receipt };
  }

  const value = await wallet.execute({ action, input });
  return { executed: true, value, receipt };
}
