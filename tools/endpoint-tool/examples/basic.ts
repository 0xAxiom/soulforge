/**
 * endpoint-tool example: wrap a local mock server as a callable tool.
 *
 * Spins up a minimal Node.js HTTP server, then calls it via buildEndpointTool
 * to demonstrate input validation, successful calls, and error handling —
 * all without external network access.
 *
 * Run: tsx tools/endpoint-tool/examples/basic.ts
 */

import { createServer } from "node:http";
import { z } from "zod";
import { buildEndpointTool } from "../src/index.js";

// ─── 1. Mock server ────────────────────────────────────────────────────────────

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    if (req.url === "/api/echo") {
      try {
        const parsed = JSON.parse(body) as { message: string };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ echo: parsed.message, length: parsed.message.length })
        );
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "bad request" }));
      }
    } else if (req.url === "/api/fail") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "internal server error" }));
    } else if (req.url === "/api/slow") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      }, 25);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

console.log(`Mock server listening on ${base}\n`);

// ─── 2. Build a typed echo tool ────────────────────────────────────────────────

const echoTool = buildEndpointTool({
  name: "echo",
  description: "Echoes a message and returns its length",
  url: `${base}/api/echo`,
  inputSchema: z.object({
    message: z.string().min(1),
  }),
  outputSchema: z.object({
    echo: z.string(),
    length: z.number(),
  }),
});

// ─── 3. Side-effect-free request plan ─────────────────────────────────────────

console.log("=== Dry-run request plan ===");
const plan = echoTool.plan({ message: "hello soulforge" });
console.log(JSON.stringify(plan, null, 2));

// ─── 4. Successful call ────────────────────────────────────────────────────────

console.log("\n=== Successful call ===");
const ok = await echoTool.call({ message: "hello soulforge" });
if (ok.ok) {
  console.log(`echo: "${ok.output.echo}" (${ok.output.length} chars)`);
  console.log(`latency: ${ok.latency_ms}ms  status: ${ok.status_code}`);
} else {
  console.error("unexpected failure:", ok.error);
}

// ─── 4. Input validation failure ──────────────────────────────────────────────

console.log("\n=== Input validation failure ===");
// Empty string fails z.string().min(1) at runtime even though it's the right type
const validationFail = await echoTool.call({ message: "" });
if (!validationFail.ok) {
  console.log(`error_type: ${validationFail.error_type}`);
  console.log(`error: ${validationFail.error}`);
}

// ─── 5. HTTP error ─────────────────────────────────────────────────────────────

console.log("\n=== HTTP error (500) ===");
const failTool = buildEndpointTool({
  name: "fail-endpoint",
  description: "Always returns 500",
  url: `${base}/api/fail`,
  inputSchema: z.object({ trigger: z.string() }),
});

const httpFail = await failTool.call({ trigger: "go" });
if (!httpFail.ok) {
  console.log(`error_type: ${httpFail.error_type}`);
  console.log(`status_code: ${httpFail.status_code}`);
  console.log(`error: ${httpFail.error}`);
}

// ─── 6. Timeout ────────────────────────────────────────────────────────────────

console.log("\n=== Timeout (1ms budget) ===");
const timeoutTool = buildEndpointTool({
  name: "timeout-test",
  description: "Will always time out",
  url: `${base}/api/slow`,
  inputSchema: z.object({ message: z.string() }),
  timeoutMs: 1,
});

const timeoutResult = await timeoutTool.call({ message: "too slow" });
if (!timeoutResult.ok) {
  console.log(`error_type: ${timeoutResult.error_type}`);
  console.log(`error: ${timeoutResult.error}`);
}

// ─── 7. Observability event shape ─────────────────────────────────────────────

console.log("\n=== Obs event (successful call) ===");
if (ok.ok) {
  console.log(JSON.stringify(ok.obs, null, 2));
}

server.close();
console.log("\nDone.");
