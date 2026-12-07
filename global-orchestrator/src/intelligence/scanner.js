import fs from "node:fs";
import path from "node:path";

const EXCLUDE_DIRS = ["node_modules", ".git", ".venv", "venv", ".kombai", "dist", "build", ".next"];
const EXCLUDE_FILES = [".env", "cookies.txt", "atlas-credentials.env", "package-lock.json"];

export class Scanner {
  constructor(repoRoot) {
    this.repoRoot = repoRoot;
  }

  scan() {
    const files = [];
    this._walkDir(this.repoRoot, files);
    return files;
  }

  _walkDir(dir, files) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(this.repoRoot, fullPath);

      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.includes(entry.name)) continue;
        if (entry.name.startsWith(".")) continue;
        this._walkDir(fullPath, files);
      } else {
        if (EXCLUDE_FILES.includes(entry.name)) continue;
        if (entry.name.endsWith(".log")) continue;
        files.push({
          path: fullPath,
          relativePath: relPath,
          name: entry.name,
          extension: path.extname(entry.name),
          size: fs.statSync(fullPath).size,
          modified: fs.statSync(fullPath).mtime.toISOString(),
        });
      }
    }
  }

  scanByExtension(extensions) {
    const all = this.scan();
    return all.filter((f) => extensions.includes(f.extension));
  }

  scanByPattern(pattern) {
    const all = this.scan();
    const regex = new RegExp(pattern);
    return all.filter((f) => regex.test(f.relativePath) || regex.test(f.name));
  }

  getInventory() {
    const files = this.scan();
    const byExtension = {};
    for (const f of files) {
      const ext = f.extension || "none";
      if (!byExtension[ext]) byExtension[ext] = [];
      byExtension[ext].push(f);
    }
    return {
      totalFiles: files.length,
      byExtension,
      files,
    };
  }
}