import { scoreMcpResourceDiscoveryCoverage } from "../score/mcp-resource-discovery-coverage.js";

const index = {
  server: "soulforge-mcp-server",
  generated_at: new Date("2026-10-14T12:00:00.000Z").toISOString(),
  resource_count: 2,
  resources: [
    {
      uri: "soulforge://tools/registry-scanner",
      name: "registry-scanner",
      primitive: "tools",
      description: "ERC-8257 registry scanner module documentation and callable surface.",
      mime_type: "text/markdown",
      read_receipt_id: "mcp-read-tools-registry-scanner",
    },
    {
      uri: "soulforge://endpoints/examples/soulforge-mcp-server",
      name: "soulforge-mcp-server",
      primitive: "endpoints",
      description: "MCP server example exposing SoulForge primitive discovery resources.",
      mime_type: "application/json",
      read_receipt_id: "mcp-read-endpoints-soulforge-mcp-server",
    },
  ],
};

const report = scoreMcpResourceDiscoveryCoverage(index, {
  expectedResources: [
    { uri: "soulforge://tools/registry-scanner", primitive: "tools" },
    { uri: "soulforge://endpoints/examples/soulforge-mcp-server", primitive: "endpoints" },
  ],
});

console.log(JSON.stringify(report, null, 2));
