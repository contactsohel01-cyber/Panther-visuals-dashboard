import { execFile } from "node:child_process";
import { validateCommand, validateArgs } from "../safety/command-validator.js";
import { redactSecrets } from "../safety/secret-redactor.js";

export class TestRunner {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd();
    this.defaultTimeout = options.defaultTimeout || 120000;
  }

  async runUnitTests(testPattern) {
    return this._runCommand("node", ["--test", testPattern || "global-orchestrator/tests/**/*.test.mjs"], {
      timeout: this.defaultTimeout,
      cwd: this.cwd,
    });
  }

  async runPlaywrightTests(testFile) {
    const args = ["npx", "playwright", "test"];
    if (testFile) args.push(testFile);
    return this._runCommand("npx", args.slice(1), {
      timeout: this.defaultTimeout,
      cwd: this.cwd,
    });
  }

  async runSyntaxCheck(filePath) {
    return this._runCommand("node", ["--check", filePath], {
      timeout: 10000,
      cwd: this.cwd,
    });
  }

  async runEjsCompile(filePath) {
    return this._runCommand("node", ["-e", `require("ejs").compileFile("${filePath}", {});`], {
      timeout: 10000,
      cwd: this.cwd,
    });
  }

  async runCustomCommand(command, args) {
    const cmdValidation = validateCommand(command);
    if (!cmdValidation.allowed) {
      return {
        success: false,
        error: `Command validation failed: ${cmdValidation.reason}`,
        command,
        args,
        exitCode: null,
        stdout: "",
        stderr: "",
        redacted: true,
      };
    }

    const argsValidation = validateArgs(args);
    if (!argsValidation.allowed) {
      return {
        success: false,
        error: `Args validation failed: ${argsValidation.reason}`,
        command,
        args,
        exitCode: null,
        stdout: "",
        stderr: "",
        redacted: true,
      };
    }

    return this._runCommand(command, args, {
      timeout: this.defaultTimeout,
      cwd: this.cwd,
    });
  }

  _runCommand(command, args, options = {}) {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve({
          success: false,
          error: `Command timed out after ${options.timeout || this.defaultTimeout}ms`,
          command,
          args,
          exitCode: null,
          stdout: "",
          stderr: "",
          timedOut: true,
          redacted: true,
        });
      }, options.timeout || this.defaultTimeout);

      execFile(command, args, { cwd: options.cwd || this.cwd }, (error, stdout, stderr) => {
        clearTimeout(timeout);
        const out = stdout || "";
        const err = stderr || "";
        const exitCode = error ? error.code : 0;

        resolve({
          success: exitCode === 0,
          error: successMessage(error),
          command,
          args,
          exitCode,
          stdout: redactSecrets(out),
          stderr: redactSecrets(err),
          timedOut: false,
          redacted: true,
        });
      });
    });
  }
}

function successMessage(error) {
  if (!error) return null;
  if (error.killed) return "Process was killed";
  return error.message;
}