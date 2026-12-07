import fs from "node:fs";
import path from "node:path";
import { Scanner } from "./scanner.js";
import { DependencyAnalyzer } from "./dependency-analyzer.js";

export class ContextBuilder {
  constructor(repoRoot) {
    this.repoRoot = repoRoot;
    this.scanner = new Scanner(repoRoot);
    this.analyzer = new DependencyAnalyzer(repoRoot);
  }

  async buildContext() {
    const inventory = this.scanner.getInventory();
    const pkgInfo = this.analyzer.analyzePackageJson();

    return {
      repoRoot: this.repoRoot,
      timestamp: new Date().toISOString(),
      inventory,
      packageInfo: pkgInfo,
      moduleStructure: this._getModuleStructure(),
    };
  }

  async buildTaskContext(task) {
    const context = await this.buildContext();

    // Add task-specific context
    context.task = {
      id: task.id,
      objective: task.objective,
      affectedModules: task.affectedModules || [],
      dependencies: task.dependencies || [],
    };

    // Find relevant files for affected modules
    context.relevantFiles = this._findRelevantFiles(task.affectedModules || []);

    return context;
  }

  _getModuleStructure() {
    const structure = {};
    const dirs = ["routes", "models", "middleware", "utils", "views", "socket", "config", "scripts", "tests", "public"];

    for (const dir of dirs) {
      const dirPath = path.join(this.repoRoot, dir);
      if (fs.existsSync(dirPath)) {
        const files = fs.readdirSync(dirPath);
        structure[dir] = files.filter((f) => !f.startsWith("."));
      }
    }

    return structure;
  }

  _findRelevantFiles(modules) {
    const allFiles = this.scanner.scan();
    const relevant = [];

    for (const file of allFiles) {
      const relPath = file.relativePath;
      for (const module of modules) {
        if (relPath.startsWith(`${module}/`)) {
          relevant.push(file);
          break;
        }
      }
    }

    return relevant.map((f) => f.relativePath);
  }
}