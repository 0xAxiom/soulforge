import { sha256ApiKey, verifyApiKeyRequest } from "../src/index.js";

const presentedKey = "sf_demo_endpoint_key";
const result = verifyApiKeyRequest({
  headers: { authorization: `Bearer ${presentedKey}` },
  credentials: [
    {
      keyId: "demo-key-2026-07",
      principalId: "agent:demo-caller",
      sha256: sha256ApiKey(presentedKey),
    },
  ],
  now: new Date("2026-07-09T14:00:00.000Z"),
  traceId: "trace-demo-api-key",
});

if (!result.ok) {
  throw new Error(`${result.code}: ${result.message}`);
}

console.log(
  JSON.stringify(
    {
      authorized: true,
      principal_id: result.receipt.principal_id,
      key_id: result.receipt.key_id,
      receipt: result.receipt,
    },
    null,
    2
  )
);
