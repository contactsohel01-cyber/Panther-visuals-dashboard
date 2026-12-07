import fs from "node:fs";
import path from "node:path";

export class ReportGenerator {
  constructor(stateManager, reportsDir = "global-orchestrator/reports") {
    this.state = stateManager;
    this.reportsDir = path.resolve(reportsDir);
    this._ensureDir();
  }

  _ensureDir() {
    if (!fs.existsSync(this.reportsDir)) {
      fs.mkdirSync(this.reportsDir, { recursive: true });
    }
  }

  generateTaskReport(taskId) {
    const task = this.state.getTaskSync ? this.state.getTaskSync(taskId) : null;
    if (!task) {
      return { error: `Task ${taskId} not found` };
    }

    const report = {
      taskId,
      task: {
        id: task.id,
        objective: task.objective,
        status: task.status,
        priority: task.priority,
        dependencies: task.dependencies,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        executionCount: task.executionCount,
      },
      result: task.result,
      error: task.error,
      generatedAt: new Date().toISOString(),
    };

    return report;
  }

  generateExecutionSummary() {
    const tasks = this.state.getAllTasksSync ? this.state.getAllTasksSync() : {};
    const taskList = Object.values(tasks);

    const summary = {
      total: taskList.length,
      byStatus: {},
      recentFailures: [],
      generatedAt: new Date().toISOString(),
    };

    for (const task of taskList) {
      const status = task.status || "unknown";
      if (!summary.byStatus[status]) summary.byStatus[status] = 0;
      summary.byStatus[status]++;

      if (task.status === "failed" && task.error) {
        summary.recentFailures.push({
          taskId: task.id,
          objective: task.objective,
          error: task.error,
          failedAt: task.completedAt,
        });
      }
    }

    return summary;
  }

  generateChangedFilesReport(taskId) {
    const task = this.state.getTaskSync ? this.state.getTaskSync(taskId) : null;
    if (!task) {
      return { error: `Task ${taskId} not found` };
    }

    return {
      taskId,
      changedFiles: task.changedFiles || [],
      filesAffected: task.affectedModules || [],
      generatedAt: new Date().toISOString(),
    };
  }

  saveReport(reportId, report) {
    const file = path.join(this.reportsDir, `${reportId}.json`);
    const data = {
      ...report,
      reportId,
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    return data;
  }

  listReports() {
    if (!fs.existsSync(this.reportsDir)) {
      return [];
    }
    const files = fs.readdirSync(this.reportsDir).filter((f) => f.endsWith(".json"));
    return files.map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(this.reportsDir, f), "utf8"));
      } catch (e) {
        return null;
      }
    }).filter(Boolean);
  }
}