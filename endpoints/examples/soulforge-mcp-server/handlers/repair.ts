export type RepairAction = "accept" | "decline" | "cancel";
export type RepairMode = "form" | "url";

export interface RepairEnvelope {
  status: "input-required";
  mode: RepairMode;
  request_id: string;
  reason: "missing_non_secret_parameter" | "external_authorization_required";
  elicitation?: {
    method: "elicitation/create";
    requestedSchema: Record<string, unknown>;
    allowed_actions: RepairAction[];
  };
  url_handoff?: {
    url: string;
    expires_at: string;
    receipt_required: true;
  };
  resume_contract: {
    on_accept: "validate schema, then retry exactly once";
    on_decline: "return declined without side effects";
    on_cancel: "return cancelled without side effects";
  };
}

const resumeContract: RepairEnvelope["resume_contract"] = {
  on_accept: "validate schema, then retry exactly once",
  on_decline: "return declined without side effects",
  on_cancel: "return cancelled without side effects",
};

export function formRepair(input: {
  requestId: string;
  requestedSchema: Record<string, unknown>;
  clientSupportsElicitation: boolean;
}): RepairEnvelope {
  if (!input.clientSupportsElicitation) {
    throw new Error("cannot use form elicitation without client capability");
  }
  if (!input.requestId.trim()) throw new Error("requestId is required");

  return {
    status: "input-required",
    mode: "form",
    request_id: input.requestId,
    reason: "missing_non_secret_parameter",
    elicitation: {
      method: "elicitation/create",
      requestedSchema: input.requestedSchema,
      allowed_actions: ["accept", "decline", "cancel"],
    },
    resume_contract: resumeContract,
  };
}

export function urlRepair(input: {
  requestId: string;
  url: string;
  expiresAt: string;
}): RepairEnvelope {
  const url = new URL(input.url);
  if (url.protocol !== "https:") throw new Error("URL repair requires HTTPS");
  if (!input.requestId.trim()) throw new Error("requestId is required");
  if (!input.expiresAt.trim()) throw new Error("expiresAt is required");

  return {
    status: "input-required",
    mode: "url",
    request_id: input.requestId,
    reason: "external_authorization_required",
    url_handoff: { url: url.toString(), expires_at: input.expiresAt, receipt_required: true },
    resume_contract: resumeContract,
  };
}

export function resolveRepairAction(action: RepairAction):
  | { status: "accepted"; retry: true }
  | { status: "declined"; retry: false }
  | { status: "cancelled"; retry: false } {
  if (action === "accept") return { status: "accepted", retry: true };
  if (action === "decline") return { status: "declined", retry: false };
  return { status: "cancelled", retry: false };
}
