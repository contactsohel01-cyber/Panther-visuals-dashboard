import fs from "node:fs";
import path from "node:path";

export class DependencyAnalyzer {
  constructor(repoRoot) {
    this.repoRoot = repoRoot;
  }

  analyzePackageJson() {
    const pkgPath = path.join(this.repoRoot, "package.json");
    if (!fs.existsSync(pkgPath)) {
      return null;
    }
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return {
      name: pkg.name,
      version: pkg.version,
      scripts: pkg.scripts || {},
      dependencies: pkg.dependencies || {},
      devDependencies: pkg.devDependencies || {},
      dependencyCount: Object.keys(pkg.dependencies || {}).length,
      devDependencyCount: Object.keys(pkg.devDependencies || {}).length,
      totalDependencyCount: Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length,
    };
  }

  analyzeImportGraph(files) {
    const imports = {};
    const importPattern = /^(?:import|export).*?from\s+["']([^"']+)["']/gm;
    const requirePattern = /require\(["']([^"']+)["']\)/gm;

    for (const file of files) {
      if (file.extension !== ".js" && file.extension !== ".mjs") continue;
      try {
        const content = fs.readFileSync(file.path, "utf8");
        const fileImports = new Set();

        let match;
        while ((match = importPattern.exec(content)) !== null) {
          fileImports.add(match[1]);
        }
        while ((match = requirePattern.exec(content)) !== null) {
          fileImports.add(match[1]);
        }

        if (fileImports.size > 0) {
          imports[file.relativePath] = Array.from(fileImports);
        }
      } catch (e) {
        // Skip unreadable files
      }
    }

    return imports;
  }

  getAffectedModules(changedFiles) {
    const pkg = this.analyzePackageJson();
    const modules = new Set();

    for (const file of changedFiles) {
      const relPath = file.relativePath || file;
      if (relPath.startsWith("routes/")) modules.add("routes");
      if (relPath.startsWith("models/")) modules.add("models");
      if (relPath.startsWith("middleware/")) modules.add("middleware");
      if (relPath.startsWith("utils/")) modules.add("utils");
      if (relPath.startsWith("views/")) modules.add("views");
      if (relPath.startsWith("socket/")) modules.add("socket");
      if (relPath === "server.js") modules.add("server");
      if (relPath === "package.json") modules.add("dependencies");
      if (relPath.startsWith("config/")) modules.add("config");
      if (relPath.startsWith("scripts/")) modules.add("scripts");
      if (relPath.startsWith("tests/")) modules.add("tests");
    }

    return Array.from(modules);
  }
}