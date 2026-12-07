#!/usr/bin/env node
import { Orchestrator } from "./src/core/orchestrator.js";

const command = process.argv[2];
const arg1 = process.argv[3];
const arg2 = process.argv[4];

const orchestrator = new Orchestrator();

async function main() {
  await orchestrator.init();

  switch (command) {
    case "init": {
      const status = await orchestrator.status();
      console.log("=== Global Orchestrator Initialized ===");
      console.log(`OpenCode available: ${status.opencodeAvailable}`);
      console.log(`OpenCode version: ${status.opencodeVersion || "N/A"}`);
      console.log(`Total tasks: ${status.totalTasks}`);
      console.log(`Tasks by status:`, JSON.stringify(status.byStatus, null, 2));
      break;
    }

    case "status": {
      const status = await orchestrator.status();
      console.log("=== Orchestrator Status ===");
      console.log(JSON.stringify(status, null, 2));
      break;
    }

    case "scan": {
      const context = await orchestrator.scan();
      console.log("=== Repository Scan ===");
      console.log(`Total files: ${context.inventory.totalFiles}`);
      console.log(`Package: ${context.packageInfo?.name || "unknown"} v${context.packageInfo?.version || "?"}`);
      console.log(`Dependencies: ${context.packageInfo?.dependencyCount || 0}`);
      console.log(`Dev dependencies: ${context.packageInfo?.devDependencyCount || 0}`);
      console.log("Module structure:", JSON.stringify(context.moduleStructure, null, 2));
      break;
    }

    case "plan": {
      if (!arg1) {
        console.error("Usage: node cli.js plan \"Feature request\"");
        process.exit(1);
      }
      const result = await orchestrator.plan(arg1);
      console.log("=== Task Plan Created ===");
      console.log(`Task ID: ${result.task.id}`);
      console.log(`Objective: ${result.task.objective}`);
      console.log(`Status: ${result.task.status}`);
      console.log(`Priority: ${result.task.priority}`);
      console.log(`Affected modules: ${result.task.affectedModules.join(", ") || "none"}`);
      console.log(`Dependencies: ${result.task.dependencies.join(", ") || "none"}`);
      console.log(`Acceptance criteria:`, result.task.acceptanceCriteria);
      break;
    }

    case "run": {
      if (!arg1) {
        console.error("Usage: node cli.js run <task-id>");
        process.exit(1);
      }
      const result = await orchestrator.run(arg1);
      console.log("=== Task Execution Result ===");
      console.log(`Task ID: ${result.taskId}`);
      console.log(`Success: ${result.success}`);
      console.log(`Status: ${result.status}`);
      if (result.error) console.log(`Error: ${result.error}`);
      if (result.result) console.log(`Result: ${result.result}`);
      if (result.sessionId) console.log(`Session ID: ${result.sessionId}`);
      if (result.durationMs) console.log(`Duration: ${result.durationMs.toFixed(2)}ms`);
      break;
    }

    case "verify": {
      if (!arg1) {
        console.error("Usage: node cli.js verify <task-id>");
        process.exit(1);
      }
      const result = await orchestrator.verify(arg1);
      console.log("=== Verification Result ===");
      console.log(`Task ID: ${result.taskId}`);
      console.log(`Tests passed: ${result.testsPassed}`);
      console.log(`Exit code: ${result.exitCode}`);
      console.log(`Security safe: ${result.securitySafe}`);
      console.log(`Regressions: ${result.regressions.length}`);
      if (result.testError) console.log(`Test error: ${result.testError}`);
      break;
    }

    case "history": {
      const result = await orchestrator.history();
      console.log("=== Task History ===");
      console.log(`Total tasks: ${result.total}`);
      for (const t of result.tasks) {
        console.log(`  ${t.id} | ${t.status} | ${t.priority} | ${t.objective}`);
      }
      break;
    }

    case "report": {
      if (!arg1) {
        console.error("Usage: node cli.js report <task-id>");
        process.exit(1);
      }
      const result = await orchestrator.report(arg1);
      console.log("=== Task Report ===");
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "resume": {
      const result = await orchestrator.resume();
      console.log("=== Resume Result ===");
      console.log(`Resumed: ${result.resumed} tasks`);
      for (const r of result.results) {
        console.log(`  ${r.taskId || "?"} | ${r.status || "?"} | ${r.reason || ""}`);
      }
      break;
    }

    case "opencode-status": {
      const result = await orchestrator.getOpenCodeStatus();
      console.log("=== OpenCode Status ===");
      console.log(`Available: ${result.available}`);
      console.log(`Version: ${result.version || "N/A"}`);
      break;
    }

    default: {
      console.log("Panther Global Orchestrator CLI");
      console.log("");
      console.log("Usage: node cli.js <command> [args]");
      console.log("");
      console.log("Commands:");
      console.log("  init                          Initialize and show status");
      console.log("  status                        Show orchestrator status");
      console.log("  scan                          Scan repository structure");
      console.log("  plan \"<request>\"              Create a task plan from a request");
      console.log("  run <task-id>                 Execute a task");
      console.log("  verify <task-id>              Verify a task (run tests, check regressions)");
      console.log("  history                       Show task history");
      console.log("  report <task-id>              Generate a task report");
      console.log("  resume                        Resume interrupted tasks");
      console.log("  opencode-status               Check OpenCode availability");
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error("Orchestrator error:", err.message);
  process.exit(1);
});