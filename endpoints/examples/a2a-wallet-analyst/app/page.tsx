export default function Page() {
  return (
    <main>
      <h1 style={{ color: "#60a5fa" }}>A2A Wallet Analyst</h1>
      <p>An A2A-compatible agent endpoint. Send a wallet address, get a structured profile back.</p>

      <h2 style={{ marginTop: "2rem", color: "#a78bfa" }}>Endpoints</h2>
      <ul>
        <li>
          <code>GET /.well-known/agent.json</code> — A2A Agent Card (machine-readable discovery)
        </li>
        <li>
          <code>GET /api/manifest</code> — SoulForge endpoint manifest
        </li>
        <li>
          <code>POST /api/a2a</code> — A2A JSON-RPC endpoint (message/send)
        </li>
      </ul>

      <h2 style={{ marginTop: "2rem", color: "#a78bfa" }}>Example call</h2>
      <pre
        style={{
          background: "#111",
          padding: "1rem",
          borderRadius: "6px",
          fontSize: "0.8rem",
          overflowX: "auto",
        }}
      >
        {`curl -X POST /api/a2a \\
  -H 'content-type: application/json' \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "message/send",
    "params": {
      "message": {
        "messageId": "msg-001",
        "role": "user",
        "parts": [{ "kind": "text", "text": "Profile 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" }]
      }
    }
  }'`}
      </pre>

      <p style={{ marginTop: "1rem", fontSize: "0.85rem", color: "#888" }}>
        Source:{" "}
        <a
          href="https://github.com/0xAxiom/soulforge"
          style={{ color: "#60a5fa" }}
        >
          github.com/0xAxiom/soulforge
        </a>
      </p>
    </main>
  );
}
