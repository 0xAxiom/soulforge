export const runtime = "edge";

import { agentCardFromManifest } from "../../../src/a2a";
import { MANIFEST } from "../../../src/manifest";

export async function GET() {
  const baseUrl =
    process.env.AGENT_BASE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

  const card = agentCardFromManifest(MANIFEST, baseUrl);
  return Response.json(card);
}
