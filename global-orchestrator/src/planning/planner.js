import { randomUUID } from "node:crypto";

export class Planner {
  constructor(taskManager) {
    this.taskManager = taskManager;
  }

  async createPlan(parsedRequirement, options = {}) {
    const taskId = options.taskId || randomUUID();

    // Check for duplicate
    const existing = await this.taskManager.getTask(taskId);
    if (existing) {
      throw new Error(`Task ${taskId} already exists`);
    }

    const spec = {
      id: taskId,
      objective: parsedRequirement.objective,
      description: parsedRequirement.description,
      priority: options.priority || "medium",
      dependencies: options.dependencies || [],
      affectedModules: parsedRequirement.affectedModules || [],
      acceptanceCriteria: parsedRequirement.acceptanceCriteria || [],
      risks: parsedRequirement.risks || [],
      securityImplications: parsedRequirement.securityImplications || "",
      requiredTests: parsedRequirement.requiredTests || [],
    };

    const task = await this.taskManager.createTask(spec);
    return task;
  }

  async getExecutionOrder(taskIds) {
    // Topological sort
    const visited = new Set();
    const order = [];

    const visit = async (id) => {
      if (visited.has(id)) return;
      visited.add(id);

      const task = await this.taskManager.getTask(id);
      if (task && task.dependencies) {
        for (const dep of task.dependencies) {
          await visit(dep);
        }
      }
      order.push(id);
    };

    for (const id of taskIds) {
      await visit(id);
    }

    return order;
  }

  async detectCycles(taskIds) {
    const graph = {};
    for (const id of taskIds) {
      const task = await this.taskManager.getTask(id);
      if (task) {
        graph[id] = task.dependencies || [];
      }
    }

    const visited = new Set();
    const recStack = new Set();

    const dfs = (id) => {
      if (recStack.has(id)) return true; // Cycle found
      if (visited.has(id)) return false;

      visited.add(id);
      recStack.add(id);

      for (const dep of (graph[id] || [])) {
        if (dfs(dep)) return true;
      }

      recStack.delete(id);
      return false;
    };

    for (const id of taskIds) {
      if (dfs(id)) return true;
    }

    return false;
  }
}