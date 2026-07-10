import { describe, expect, it } from "vitest";
import { sha256ApiKey, verifyApiKeyRequest } from "./api-key.js";

const now = new Date("2026-07-09T14:00:00.000Z");
const liveKey = "sf_live_agent_key_123";
const hashedKey = "sf_hashed_agent_key_456";

const credentials = [
  {
    keyId: "local-demo-key",
    principalId: "agent:local-demo",
    key: liveKey,
  },
  {
    keyId: "hashed-demo-key",
    principalId: "agent:hashed-demo",
    sha256: sha256ApiKey(hashedKey),
  },
];

describe("verifyApiKeyRequest", () => {
  it("accepts a bearer API key and returns an observability-safe receipt", () => {
    const result = verifyApiKeyRequest({
      headers: { authorization: `Bearer ${liveKey}` },
      credentials,
      now,
      traceId: "trace-api-key-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);

    expect(result.credential.keyId).toBe("local-demo-key");
    expect(result.receipt).toEqual({
      provider: "api-key",
      principal_id: "agent:local-demo",
      key_id: "local-demo-key",
      verified_at: "2026-07-09T14:00:00.000Z",
      credential_sha256: sha256ApiKey(liveKey),
      trace_id: "trace-api-key-1",
    });
    expect(JSON.stringify(result.receipt)).not.toContain(liveKey);
  });

  it("accepts hashed production credentials without storing plaintext keys", () => {
    const result = verifyApiKeyRequest({
      headers: { authorization: `Bearer ${hashedKey}` },
      credentials,
      now,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.credential).toMatchObject({ keyId: "hashed-demo-key", principalId: "agent:hashed-demo" });
    expect(result.credential.key).toBeUndefined();
  });

  it("supports custom x-api-key style headers", () => {
    const result = verifyApiKeyRequest({
      headers: { "x-api-key": liveKey },
      headerName: "x-api-key",
      credentials,
      now,
    });

    expect(result.ok).toBe(true);
  });

  it("fails closed for missing, malformed, and invalid keys", () => {
    expect(verifyApiKeyRequest({ headers: {}, credentials, now })).toMatchObject({
      ok: false,
      code: "missing-key",
    });

    expect(
      verifyApiKeyRequest({ headers: { authorization: liveKey }, credentials, now })
    ).toMatchObject({ ok: false, code: "malformed-authorization" });

    expect(
      verifyApiKeyRequest({ headers: { authorization: "Bearer wrong" }, credentials, now })
    ).toMatchObject({ ok: false, code: "invalid-key" });
  });

  it("fails closed when no usable credential material is configured", () => {
    expect(
      verifyApiKeyRequest({
        headers: { authorization: `Bearer ${liveKey}` },
        credentials: [{ keyId: "broken", principalId: "agent:broken" }],
        now,
      })
    ).toMatchObject({ ok: false, code: "missing-credential" });
  });
});
