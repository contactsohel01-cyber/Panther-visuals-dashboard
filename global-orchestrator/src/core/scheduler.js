export class Scheduler {
  constructor(taskManager, executor) {
    this.taskManager = taskManager;
    this.executor = executor;
    this._running = new Set();
    this._locked = new Map();
  }

  async getNextRunnableTask() {
    const pending = await this.taskManager.getPendingTasks();
    const running = await this.taskManager.getRunningTasks();
    const runningIds = new Set(running.map((t) => t.id));

    for (const task of pending) {
      if (runningIds.has(task.id)) continue;
      if (this._running.has(task.id)) continue;

      const depCheck = await this.taskManager.checkDependencies(task.id);
      if (depCheck.satisfied) {
        return task;
      }

      // Mark as blocked if dependencies are not met
      if (depCheck.reason === "Missing dependencies" || depCheck.reason === "Incomplete dependencies") {
        await this.taskManager.updateStatus(task.id, "blocked");
      }
    }

    return null;
  }

  async hasRunningTasks() {
    const running = await this.taskManager.getRunningTasks();
    return running.length > 0;
  }

  async isTaskLocked(taskId) {
    return this._locked.has(taskId);
  }

  async lockTask(taskId, reason) {
    if (this._locked.has(taskId)) {
      return false;
    }
    this._locked.set(taskId, { reason, lockedAt: new Date().toISOString() });
    return true;
  }

  async unlockTask(taskId) {
    this._locked.delete(taskId);
  }

  async getLockedTasks() {
    return Array.from(this._locked.entries()).map(([id, info]) => ({ id, ...info }));
  }

  async runNext() {
    const task = await this.getNextRunnableTask();
    if (!task) {
      return null;
    }

    const locked = await this.lockTask(task.id, "Execution in progress");
    if (!locked) {
      return null;
    }

    try {
      return await this.executor.execute(task);
    } finally {
      await this.unlockTask(task.id);
      this._running.delete(task.id);
    }
  }
}