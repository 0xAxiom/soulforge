import { PersonalOpsAgent } from "./agent.js";

async function main(): Promise<void> {
  const agent = new PersonalOpsAgent();

  try {
    console.log("--- Personal Ops Agent Demo ---\n");

    // 1. Dry-run: see the plan before executing
    console.log("1. Planning (dry-run)...");
    const dryReport = await agent.run({
      task: "Check health of all 32 deployed tool endpoints and report any failures",
      dry_run: true
    });
    console.log("Plan:", JSON.stringify(dryReport, null, 2));

    // 2. Execute the full lifecycle
    console.log("\n2. Executing full lifecycle...");
    const report = await agent.run({
      task: "Check health of all 32 deployed tool endpoints and report any failures",
      dry_run: false
    });
    console.log("Report:", JSON.stringify(report, null, 2));

    // 3. Run a second similar task — should recall the first
    console.log("\n3. Running similar task (should recall prior)...");
    const report2 = await agent.run({
      task: "Verify endpoint health status for production tools",
      dry_run: false
    });
    console.log("Report:", JSON.stringify(report2, null, 2));

    console.log("\n--- Done ---");
  } finally {
    agent.close();
  }
}

main().catch((error) => {
  console.error("Demo failed:", error);
  process.exit(1);
});
