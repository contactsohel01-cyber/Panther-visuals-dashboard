import { StateManager } from "../state-manager.js";
import { TaskManager } from "./task-manager.js";
import { Scheduler } from "./scheduler.js";
import { Planner } from "../planning/planner.js";
import { RequirementParser } from "../planning/requirement-parser.js";
import { AgentManager } from "../agents/opencode-adapter.js";
import { Executor } from "../execution/executor.js";
import { TestRunner } from "../quality/test-runner.js";
import { RegressionEngine } from "../quality/regression-engine.js";
import { SecurityChecks } from "../quality/security-checks.js";
import { ReportGenerator } from "../reporting/report-generator.js";
import { ContextBuilder } from "../intelligence/context-builder.js";
import { DependencyAnalyzer } from "../intelligence/dependency-analyzer.js";

export class Orchestrator {
  constructor(options = {}) {
    this.repoRoot = options.repoRoot || process.cwd();
    this.state = new StateManager();
    this.taskManager = new TaskManager(this.state);
    this.executor = new Executor(options.executor || {});
    this.scheduler = new Scheduler(this.taskManager, this.executor);
    this.planner = new Planner(this.taskManager);
    this.requirementParser = new RequirementParser();
    this.agentManager = new AgentManager();
    this.testRunner = new TestRunner({ cwd: this.repoRoot });
    this.regressionEngine = new RegressionEngine(this.state);
    this.securityChecks = new SecurityChecks();
    this.reportGenerator = new ReportGenerator(this.state);
    this.contextBuilder = new ContextBuilder(this.repoRoot);
    this.dependencyAnalyzer = new DependencyAnalyzer(this.repoRoot);
    this._initialized = false;
  }

  async init() {
    await this.state.getConfig();
    this._initialized = true;
    return { initialized: true, repoRoot: this.repoRoot };
  }

  async status() {
    const tasks = await this.taskManager.listTasks();
    const opencodeAvailable = await this.agentManager.isOpenCodeAvailable();
    const opencodeVersion = opencodeAvailable ? await this.agentManager.getOpenCodeVersion() : null;

    const byStatus = {};
    for (const task of tasks) {
      const s = task.status || "unknown";
      byStatus[s] = (byStatus[s] || 0) + 1;
    }

    return {
      initialized: this._initialized,
      opencodeAvailable,
      opencodeVersion,
      totalTasks: tasks.length,
      byStatus,
      tasks: tasks.map((t) => ({
        id: t.id,
        objective: t.objective,
        status: t.status,
        priority: t.priority,
        createdAt: t.createdAt,
      })),
    };
  }

  async scan() {
    const context = await this.contextBuilder.buildContext();
    return context;
  }

  async plan(request, options = {}) {
    const parsed = this.requirementParser.parse(request);

    const context = await this.contextBuilder.buildTaskContext({
      id: "temp",
      objective: parsed.objective,
      affectedModules: parsed.affectedModules,
      dependencies: [],
    });

    parsed.affectedModules = [
      ...new Set([...parsed.affectedModules, ...context.task.affectedModules]),
    ];

    const task = await this.planner.createPlan(parsed, options);

    return {
      task,
      parsed,
      context,
    };
  }

  async run(taskId) {
    const task = await this.taskManager.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const depCheck = await this.taskManager.checkDependencies(taskId);
    if (!depCheck.satisfied) {
      await this.taskManager.updateStatus(taskId, "blocked");
      return {
        success: false,
        taskId,
        status: "blocked",
        reason: depCheck.reason,
        missing: depCheck.missing,
        failed: depCheck.failed,
        incomplete: depCheck.incomplete,
      };
    }

    const allTasks = await this.taskManager.listTasks();
    const taskIds = allTasks.map((t) => t.id);
    const hasCycle = await this.planner.detectCycles(taskIds);
    if (hasCycle) {
      await this.taskManager.updateStatus(taskId, "failed");
      return {
        success: false,
        taskId,
        status: "failed",
        reason: "Cycle detected in dependency graph",
      };
    }

    await this.taskManager.updateStatus(taskId, "running");
    await this.taskManager.incrementExecutionCount(taskId);

    const result = await this.executor.execute(task);

    if (result.success) {
      await this.taskManager.updateStatus(taskId, "completed");
      await this.taskManager.setResult(taskId, result.output);
    } else {
      await this.taskManager.updateStatus(taskId, "failed");
      await this.taskManager.setError(taskId, result.error);
    }

    return {
      success: result.success,
      taskId,
      status: task.status,
      result: result.output,
      error: result.error,
      durationMs: result.durationMs,
      sessionId: result.sessionId,
    };
  }

  async verify(taskId) {
    const task = await this.taskManager.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const testResults = await this.testRunner.runUnitTests();

    const baseline = await this.regressionEngine.compareWithBaseline(taskId, {
      [taskId]: testResults,
    });

    const security = await this.securityChecks.checkCommandSafety("node", ["--test"]);

    const verification = {
      taskId,
      taskStatus: task.status,
      testsPassed: testResults.success,
      testOutput: testResults.stdout,
      testError: testResults.stderr,
      exitCode: testResults.exitCode,
      regressions: baseline.regressions || [],
      securitySafe: security.safe,
      securityIssues: security.issues,
      verifiedAt: new Date().toISOString(),
    };

    if (verification.testsPassed && verification.securitySafe && verification.regressions.length === 0) {
      await this.taskManager.setResult(taskId, {
        ...task.result,
        verification,
      });
    }

    return verification;
  }

  async history() {
    const tasks = await this.taskManager.listTasks();
    return {
      total: tasks.length,
      tasks: tasks.map((t) => ({
        id: t.id,
        objective: t.objective,
        status: t.status,
        priority: t.priority,
        createdAt: t.createdAt,
        startedAt: t.startedAt,
        completedAt: t.completedAt,
        executionCount: t.executionCount,
        error: t.error,
      })),
    };
  }

  async report(taskId) {
    return this.reportGenerator.generateTaskReport(taskId);
  }

  async resume() {
    const interrupted = await this.taskManager.getRunningTasks();
    const results = [];

    for (const task of interrupted) {
      const depCheck = await this.taskManager.checkDependencies(task.id);
      if (depCheck.satisfied) {
        await this.taskManager.updateStatus(task.id, "pending");
        const result = await this.run(task.id);
        results.push(result);
      } else {
        results.push({
          taskId: task.id,
          status: "blocked",
          reason: depCheck.reason,
        });
      }
    }

    return {
      resumed: results.length,
      results,
    };
  }

  async getOpenCodeStatus() {
    const available = await this.agentManager.isOpenCodeAvailable();
    const version = available ? await this.agentManager.getOpenCodeVersion() : null;
    return { available, version };
  }
}