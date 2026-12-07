import { randomUUID } from "node:crypto";
import { StateManager } from "../state-manager.js";

const STATUSES = ["pending", "running", "blocked", "failed", "completed", "cancelled"];

export class TaskManager {
  constructor(stateManager) {
    this.state = stateManager;
  }

  async createTask(spec) {
    const taskId = spec.id || randomUUID();
    const existing = await this.state.getTask(taskId);
    if (existing) {
      throw new Error(`Task ${taskId} already exists`);
    }

    const task = {
      id: taskId,
      objective: spec.objective,
      description: spec.description,
      status: "pending",
      priority: spec.priority || "medium",
      dependencies: spec.dependencies || [],
      affectedModules: spec.affectedModules || [],
      acceptanceCriteria: spec.acceptanceCriteria || [],
      risks: spec.risks || [],
      securityImplications: spec.securityImplications || [],
      requiredTests: spec.requiredTests || [],
      result: null,
      error: null,
      executionCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      sessionId: null,
    };

    await this.state.setTask(taskId, task);
    return task;
  }

  async getTask(taskId) {
    return this.state.getTask(taskId);
  }

  async listTasks() {
    const tasks = await this.state.getAllTasks();
    return Object.values(tasks).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  async getPendingTasks() {
    return this.state.getTasksByStatus("pending");
  }

  async getRunningTasks() {
    return this.state.getTasksByStatus("running");
  }

  async getBlockedTasks() {
    return this.state.getTasksByStatus("blocked");
  }

  async getFailedTasks() {
    return this.state.getTasksByStatus("failed");
  }

  async getCompletedTasks() {
    return this.state.getTasksByStatus("completed");
  }

  async updateStatus(taskId, status) {
    if (!STATUSES.includes(status)) {
      throw new Error(`Invalid status: ${status}`);
    }
    const task = await this.state.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const now = new Date().toISOString();
    const updates = { status, updatedAt: now };

    if (status === "running" && !task.startedAt) {
      updates.startedAt = now;
    }
    if (status === "completed" || status === "failed" || status === "cancelled") {
      updates.completedAt = now;
    }

    return this.state.setTask(taskId, { ...task, ...updates });
  }

  async setResult(taskId, result) {
    const task = await this.state.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    return this.state.setTask(taskId, { ...task, result });
  }

  async setError(taskId, error) {
    const task = await this.state.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    return this.state.setTask(taskId, { ...task, error });
  }

  async setSessionId(taskId, sessionId) {
    const task = await this.state.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    return this.state.setTask(taskId, { ...task, sessionId });
  }

  async incrementExecutionCount(taskId) {
    const task = await this.state.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    return this.state.setTask(taskId, {
      ...task,
      executionCount: (task.executionCount || 0) + 1,
    });
  }

  async deleteTask(taskId) {
    return this.state.deleteTask(taskId);
  }

  async checkDependencies(taskId) {
    const task = await this.state.getTask(taskId);
    if (!task) {
      return { satisfied: false, reason: "Task not found" };
    }

    const deps = task.dependencies || [];
    const missing = [];
    const failed = [];
    const incomplete = [];

    for (const depId of deps) {
      const dep = await this.state.getTask(depId);
      if (!dep) {
        missing.push(depId);
      } else if (dep.status === "failed") {
        failed.push(depId);
      } else if (dep.status !== "completed") {
        incomplete.push(depId);
      }
    }

    if (missing.length > 0) {
      return { satisfied: false, reason: "Missing dependencies", missing };
    }
    if (failed.length > 0) {
      return { satisfied: false, reason: "Failed dependencies", failed };
    }
    if (incomplete.length > 0) {
      return { satisfied: false, reason: "Incomplete dependencies", incomplete };
    }

    return { satisfied: true };
  }

  async getDependents(taskId) {
    return this.state.getTasksByDependency(taskId);
  }
}