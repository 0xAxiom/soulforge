export const runtime = "edge";

import { MANIFEST } from "../../../src/manifest";

export async function GET() {
  return Response.json(MANIFEST);
}
