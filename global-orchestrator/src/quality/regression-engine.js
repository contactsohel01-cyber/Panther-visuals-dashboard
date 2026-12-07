import fs from "node:fs";
import path from "node:path";

export class RegressionEngine {
  constructor(stateManager) {
    this.state = stateManager;
    this.baselinesDir = path.resolve("global-orchestrator/state/baselines");
    this._ensureDirs();
  }

  _ensureDirs() {
    if (!fs.existsSync(this.baselinesDir)) {
      fs.mkdirSync(this.baselinesDir, { recursive: true });
    }
  }

  async captureBaseline(taskId) {
    const testResults = await this.state.getAllExecutions();
    const baseline = {
      taskId,
      timestamp: new Date().toISOString(),
      testResults,
    };

    const file = path.join(this.baselinesDir, `baseline-${taskId}.json`);
    fs.writeFileSync(file, JSON.stringify(baseline, null, 2));
    return baseline;
  }

  async compareWithBaseline(taskId, currentResults) {
    const file = path.join(this.baselinesDir, `baseline-${taskId}.json`);
    if (!fs.existsSync(file)) {
      return {
        hasBaseline: false,
        message: "No baseline found for this task",
        regressions: [],
        improvements: [],
      };
    }

    const baseline = JSON.parse(fs.readFileSync(file, "utf8"));
    const regressions = [];
    const improvements = [];

    // Compare test results
    const baselineTests = baseline.testResults || {};
    const currentTests = currentResults || {};

    for (const [testId, baselineResult] of Object.entries(baselineTests)) {
      const currentResult = currentTests[testId];
      if (!currentResult) continue;

      if (baselineResult.success && !currentResult.success) {
        regressions.push({
          testId,
          baseline: "passed",
          current: "failed",
          error: currentResult.error,
        });
      }
      if (!baselineResult.success && currentResult.success) {
        improvements.push({
          testId,
          baseline: "failed",
          current: "passed",
        });
      }
    }

    return {
      hasBaseline: true,
      regressions,
      improvements,
      totalRegressions: regressions.length,
      totalImprovements: improvements.length,
    };
  }

  async getAllBaselines() {
    if (!fs.existsSync(this.baselinesDir)) {
      return [];
    }
    const files = fs.readdirSync(this.baselinesDir).filter((f) => f.endsWith(".json"));
    return files.map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(this.baselinesDir, f), "utf8"));
      } catch (e) {
        return null;
      }
    }).filter(Boolean);
  }
}