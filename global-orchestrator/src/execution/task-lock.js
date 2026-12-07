import fs from "node:fs";
import path from "node:path";

const LOCK_DIR = path.resolve("global-orchestrator/state/locks");

export function ensureLockDir() {
  if (!fs.existsSync(LOCK_DIR)) {
    fs.mkdirSync(LOCK_DIR, { recursive: true });
  }
  return LOCK_DIR;
}

export class TaskLock {
  constructor(taskId) {
    this.taskId = taskId;
    this.lockFile = path.join(LOCK_DIR, `${taskId}.lock`);
    this.acquired = false;
  }

  acquire(timeoutMs = 30000) {
    ensureLockDir();
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      try {
        // Try to create the lock file exclusively (O_EXCL equivalent)
        const fd = fs.openSync(this.lockFile, "wx");
        fs.writeSync(fd, JSON.stringify({
          taskId: this.taskId,
          acquiredAt: new Date().toISOString(),
          pid: process.pid,
        }));
        fs.closeSync(fd);
        this.acquired = true;
        return true;
      } catch (err) {
        if (err.code === "EEXIST") {
          // Lock exists, check if it's stale (process dead)
          try {
            const lockData = JSON.parse(fs.readFileSync(this.lockFile, "utf8"));
            const lockPid = lockData.pid;
            try {
              process.kill(lockPid, 0); // Check if process exists
              // Process is alive, lock is valid
            } catch {
              // Process is dead, lock is stale - remove it
              fs.unlinkSync(this.lockFile);
              continue; // Retry
            }
          } catch {
            // Corrupt lock file, remove it
            fs.unlinkSync(this.lockFile);
            continue;
          }
        } else {
          throw err;
        }

        // Small sleep before retry
        const sleepStart = Date.now();
        while (Date.now() - sleepStart < 100) {
          // busy wait
        }
      }
    }

    return false;
  }

  release() {
    if (this.acquired && fs.existsSync(this.lockFile)) {
      try {
        fs.unlinkSync(this.lockFile);
      } catch (err) {
        // Ignore errors on release
      }
      this.acquired = false;
    }
  }

  static isLocked(taskId) {
    ensureLockDir();
    const lockFile = path.join(LOCK_DIR, `${taskId}.lock`);
    if (!fs.existsSync(lockFile)) {
      return false;
    }
    try {
      const lockData = JSON.parse(fs.readFileSync(lockFile, "utf8"));
      try {
        process.kill(lockData.pid, 0);
        return true; // Process alive, lock is valid
      } catch {
        return false; // Process dead, lock is stale
      }
    } catch {
      return true; // Corrupt file, treat as locked
    }
  }

  static forceRelease(taskId) {
    ensureLockDir();
    const lockFile = path.join(LOCK_DIR, `${taskId}.lock`);
    if (fs.existsSync(lockFile)) {
      fs.unlinkSync(lockFile);
      return true;
    }
    return false;
  }
}