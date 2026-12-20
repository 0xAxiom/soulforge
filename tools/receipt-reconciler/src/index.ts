export type ReceiptEvent = {
  readonly kind: "tool_call" | "receipt";
  readonly name: string;
  readonly receipt_id?: string;
  readonly ok: boolean;
};

export type ReceiptReconciliation = {
  readonly valid: boolean;
  readonly actionCount: number;
  readonly receiptCount: number;
  readonly matched: readonly string[];
  readonly missingReceipts: readonly string[];
  readonly orphanReceipts: readonly string[];
  readonly duplicateReceiptIds: readonly string[];
  readonly conflicts: readonly string[];
};

/** Reconcile economic/tool actions with exactly one matching receipt each. */
export function reconcileReceipts(
  events: readonly ReceiptEvent[]
): ReceiptReconciliation {
  const actions = events.filter((event) => event.kind === "tool_call");
  const receipts = events.filter((event) => event.kind === "receipt");
  const actionIds = new Set(
    actions.flatMap((event) => (event.receipt_id ? [event.receipt_id] : []))
  );
  const receiptIds = new Map<string, ReceiptEvent[]>();

  for (const receipt of receipts) {
    if (!receipt.receipt_id) continue;
    const bucket = receiptIds.get(receipt.receipt_id) ?? [];
    bucket.push(receipt);
    receiptIds.set(receipt.receipt_id, bucket);
  }

  const matched: string[] = [];
  const missingReceipts: string[] = [];
  const conflicts: string[] = [];

  for (const action of actions) {
    const id = action.receipt_id;
    if (!id || !receiptIds.has(id)) {
      if (id) missingReceipts.push(id);
      continue;
    }

    const matching = receiptIds.get(id);
    if (!matching) continue;
    matched.push(id);
    if (matching.some((receipt) => receipt.ok !== action.ok)) conflicts.push(id);
  }

  const orphanReceipts = [...receiptIds.keys()].filter((id) => !actionIds.has(id));
  const duplicateReceiptIds = [...receiptIds.entries()]
    .filter(([, matching]) => matching.length > 1)
    .map(([id]) => id);
  const unique = <T>(values: readonly T[]) => [...new Set(values)];
  const normalizedMissing = unique(missingReceipts);
  const normalizedMatched = unique(matched);
  const normalizedConflicts = unique(conflicts);

  return {
    valid:
      normalizedMissing.length === 0 &&
      orphanReceipts.length === 0 &&
      duplicateReceiptIds.length === 0 &&
      normalizedConflicts.length === 0 &&
      actions.every((action) => Boolean(action.receipt_id)),
    actionCount: actions.length,
    receiptCount: receipts.length,
    matched: normalizedMatched,
    missingReceipts: normalizedMissing,
    orphanReceipts,
    duplicateReceiptIds,
    conflicts: normalizedConflicts,
  };
}
