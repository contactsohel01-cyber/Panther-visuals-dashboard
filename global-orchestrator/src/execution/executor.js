import { ProcessRunner } from "./process-runner.js";
import { TaskLock } from "./task-lock.js";
import { redactSecrets } from "../safety/secret-redactor.js";

export class Executor {
  constructor(options = {}) {
    this.processRunner = new ProcessRunner(options.processRunner || {});
    this.maxRetries = options.maxRetries || 3;
    this.retryDelayMs = options.retryDelayMs || 2000;
  }

  async execute(task) {
    const lock = new TaskLock(task.id);

    if (!lock.acquire(5000)) {
      return {
        success: false,
        error: "Could not acquire task lock",
        taskId: task.id,
        redacted: true,
      };
    }

    try {
      return await this._executeWithRetries(task);
    } finally {
      lock.release();
    }
  }

  async _executeWithRetries(task) {
    let lastError = null;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        const result = await this._executeAttempt(task, attempt);
        if (result.success) {
          return result;
        }
        lastError = result.error;
        if (attempt < this.maxRetries) {
          await this._sleep(this.retryDelayMs * attempt);
        }
      } catch (err) {
        lastError = err.message;
        if (attempt < this.maxRetries) {
          await this._sleep(this.retryDelayMs * attempt);
        }
      }
    }

    return {
      success: false,
      error: `Failed after ${this.maxRetries} attempts. Last error: ${lastError}`,
      taskId: task.id,
      redacted: true,
    };
  }

  async _executeAttempt(task, attempt) {
    // OpenCode adapter handles the actual agent execution
    const { OpenCodeAdapter } = await import("../agents/opencode-adapter.js");
    const adapter = new OpenCodeAdapter();

    const available = await adapter.isAvailable();
    if (!available) {
      return {
        success: false,
        error: "OpenCode is not available",
        taskId: task.id,
        attempt,
        redacted: true,
      };
    }

    const sessionResult = await adapter.runTask(task);
    return {
      ...sessionResult,
      taskId: task.id,
      attempt,
      redacted: true,
    };
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}