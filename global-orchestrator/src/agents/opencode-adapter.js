import { execFile } from "node:child_process";
import { validateCommand } from "../safety/command-validator.js";
import { redactSecrets } from "../safety/secret-redactor.js";

const OPENCODE_CMD = "opencode";

export class OpenCodeAdapter {
  constructor(options = {}) {
    this.defaultTimeout = options.defaultTimeout || 300000;
  }

  async isAvailable() {
    return new Promise((resolve) => {
      execFile(OPENCODE_CMD, ["--version"], {}, (error) => {
        resolve(!error);
      });
    });
  }

  async getVersion() {
    return new Promise((resolve) => {
      execFile(OPENCODE_CMD, ["--version"], {}, (error, stdout) => {
        if (error) resolve(null);
        else resolve(stdout.trim());
      });
    });
  }

  async runTask(task) {
    const startTime = process.hrtime.bigint();
    const sessionId = `task-${task.id}-${Date.now()}`;
    const prompt = this._buildPrompt(task);

    const cmdValidation = validateCommand(OPENCODE_CMD);
    if (!cmdValidation.allowed) {
      return {
        success: false,
        error: `OpenCode command validation failed: ${cmdValidation.reason}`,
        sessionId,
        taskId: task.id,
        output: "",
        exitCode: null,
        durationMs: 0,
        redacted: true,
      };
    }

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve({
          success: false,
          error: `OpenCode timed out after ${this.defaultTimeout}ms`,
          sessionId,
          taskId: task.id,
          output: "",
          exitCode: null,
          durationMs: Number(process.hrtime.bigint() - startTime) / 1_000_000,
          timedOut: true,
          redacted: true,
        });
      }, this.defaultTimeout);

      execFile(
        OPENCODE_CMD,
        ["run", "--session", sessionId, "--format", "json"],
        [prompt],
        (error, stdout, stderr) => {
          clearTimeout(timeout);
          const endTime = process.hrtime.bigint();
          const durationMs = Number(endTime - startTime) / 1_000_000;
          const out = stdout || "";
          const err = stderr || "";

          if (error) {
            resolve({
              success: false,
              error: error.message || "OpenCode execution failed",
              sessionId,
              taskId: task.id,
              output: redactSecrets(out),
              stderr: redactSecrets(err),
              exitCode: error.code,
              durationMs,
              redacted: true,
            });
            return;
          }

          let parsed = null;
          try {
            parsed = JSON.parse(out);
          } catch (e) {
            parsed = { rawOutput: out.trim() };
          }

          const success = parsed && parsed.status !== "error" && !out.toLowerCase().includes("error");

          resolve({
            success,
            sessionId,
            taskId: task.id,
            output: redactSecrets(JSON.stringify(parsed, null, 2)),
            stderr: redactSecrets(err),
            exitCode: 0,
            durationMs,
            parsed,
            redacted: true,
          });
        }
      );
    });
  }

  async listSessions() {
    return new Promise((resolve) => {
      execFile(OPENCODE_CMD, ["session", "list"], {}, (error, stdout) => {
        if (error) resolve([]);
        else resolve(stdout.trim());
      });
    });
  }

  async exportSession(sessionId) {
    return new Promise((resolve) => {
      execFile(OPENCODE_CMD, ["session", "export", sessionId], {}, (error, stdout) => {
        if (error) resolve(null);
        else {
          try { resolve(JSON.parse(stdout)); } catch { resolve(stdout); }
        }
      });
    });
  }

  _buildPrompt(task) {
    const sections = [
      `# Task: ${task.id}`,
      "",
      `## Objective`,
      task.objective,
      "",
      `## Description`,
      task.description || "No description provided.",
      "",
    ];

    if (task.affectedModules && task.affectedModules.length > 0) {
      sections.push("## Affected Modules");
      sections.push(task.affectedModules.join(", "));
      sections.push("");
    }

    if (task.dependencies && task.dependencies.length > 0) {
      sections.push("## Dependencies");
      sections.push(task.dependencies.join(", "));
      sections.push("");
    }

    if (task.acceptanceCriteria && task.acceptanceCriteria.length > 0) {
      sections.push("## Acceptance Criteria");
      task.acceptanceCriteria.forEach((c, i) => {
        sections.push(`${i + 1}. ${c}`);
      });
      sections.push("");
    }

    if (task.risks && task.risks.length > 0) {
      sections.push("## Risks");
      task.risks.forEach((r, i) => {
        sections.push(`${i + 1}. ${r}`);
      });
      sections.push("");
    }

    if (task.securityImplications) {
      sections.push("## Security Implications");
      sections.push(task.securityImplications);
      sections.push("");
    }

    if (task.requiredTests && task.requiredTests.length > 0) {
      sections.push("## Required Tests");
      task.requiredTests.forEach((t, i) => {
        sections.push(`${i + 1}. ${t}`);
      });
      sections.push("");
    }

    sections.push("## Instructions");
    sections.push("Execute this task carefully. Verify all changes. Report results clearly.");
    sections.push("When complete, provide a summary of what was done and any files changed.");

    return sections.join("\n");
  }
}

export class AgentManager {
  constructor() {
    this.adapter = new OpenCodeAdapter();
    this.activeSessions = new Map();
  }

  async isOpenCodeAvailable() {
    return this.adapter.isAvailable();
  }

  async getOpenCodeVersion() {
    return this.adapter.getVersion();
  }

  async runTask(task) {
    return this.adapter.runTask(task);
  }
}