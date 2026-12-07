import { execFile } from "node:child_process";
import { validateCommand, validateArgs } from "../safety/command-validator.js";
import { redactSecrets } from "../safety/secret-redactor.js";

export class ProcessRunner {
  constructor(options = {}) {
    this.defaultTimeout = options.defaultTimeout || 300000; // 5 minutes
    this.maxOutputSize = options.maxOutputSize || 10 * 1024 * 1024; // 10 MB
  }

  async run(command, args = [], options = {}) {
    const startTime = process.hrtime.bigint();

    // Validate command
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
        durationMs: 0,
        redacted: true,
      };
    }

    // Validate args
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
        durationMs: 0,
        redacted: true,
      };
    }

    const timeout = options.timeout || this.defaultTimeout;
    const cwd = options.cwd || process.cwd();
    const env = { ...process.env, ...options.env };

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
      }, timeout);

      const child = execFile(command, args, { cwd, env, maxBuffer: this.maxOutputSize }, (error, stdOut, stdErr) => {
        clearTimeout(timer);
        const endTime = process.hrtime.bigint();
        const durationMs = Number(endTime - startTime) / 1_000_000;

        stdout = stdOut || "";
        stderr = stdErr || "";

        if (timedOut) {
          resolve({
            success: false,
            error: `Command timed out after ${timeout}ms`,
            command,
            args,
            exitCode: null,
            stdout: redactSecrets(stdout),
            stderr: redactSecrets(stderr),
            durationMs,
            timedOut: true,
            redacted: true,
          });
          return;
        }

        const exitCode = error ? error.code : 0;
        const success = exitCode === 0;

        resolve({
          success,
          error: success ? null : error?.message || "",
          command,
          args,
          exitCode,
          stdout: redactSecrets(stdout),
          stderr: redactSecrets(stderr),
          durationMs,
          timedOut: false,
          redacted: true,
        });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        const endTime = process.hrtime.bigint();
        const durationMs = Number(endTime - startTime) / 1_000_000;

        resolve({
          success: false,
          error: err.message,
          command,
          args,
          exitCode: null,
          stdout: "",
          stderr: "",
          durationMs,
          redacted: true,
        });
      });
    });
  }
}