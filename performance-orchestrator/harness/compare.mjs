// Prints a before/after comparison from two harness result files.
//
//   node performance-orchestrator/harness/compare.mjs baseline-1200 final-1200
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const RESULTS = path.join(ROOT, "performance-orchestrator", "results");

function read(label) {
  const file = path.join(RESULTS, `${label}.json`);
  if (!fs.existsSync(file)) throw new Error(`missing result file: ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const [beforeLabel, afterLabel] = process.argv.slice(2);
if (!beforeLabel || !afterLabel) {
  console.error("usage: node compare.mjs <before-label> <after-label>");
  process.exit(1);
}
const before = read(beforeLabel);
const after = read(afterLabel);

const ratio = (a, b) => {
  if (!a || !b) return "—";
  return `${(b / a).toFixed(2)}×`;
};

console.log(`# Before/after: ${beforeLabel} → ${afterLabel}`);
console.log(`\ndataset: ${before.dataset.projects} projects, ${before.dataset.editors} editors, ${before.dataset.notifications} notifications`);
console.log(`after dataset: ${after.dataset.projects} projects, ${after.dataset.editors} editors, ${after.dataset.notifications} notifications`);

console.log("\n## Server response");
console.log("| path | before ms | after ms | Δ | before queries | after queries | before bytes | after bytes | after wire bytes |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const row of after.routes) {
  const prev = before.routes.find((r) => r.path === row.path);
  if (!prev) continue;
  console.log(
    `| ${row.path} | ${prev.medianMs} | ${row.medianMs} | ${ratio(prev.medianMs, row.medianMs)} | ${prev.queries} | ${row.queries} | ${prev.bytes} | ${row.bytes} | ${row.wireBytes} |`,
  );
}

if (before.browser && after.browser) {
  console.log("\n## Browser (cold cache, loopback Chromium)");
  console.log("| page | before TTFB | after TTFB | before FCP | after FCP | before transfer | after transfer | before DOM | after DOM |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const row of after.browser) {
    const prev = before.browser.find((b) => b.path === row.path);
    if (!prev) continue;
    console.log(
      `| ${row.path} | ${prev.ttfb} | ${row.ttfb} | ${prev.fcp} | ${row.fcp} | ${prev.transferBytes} | ${row.transferBytes} | ${prev.domNodes} | ${row.domNodes} |`,
    );
  }
}

console.log("\n## Reference measurements");
console.log(`full Project.find().lean(): ${before.referenceDbWork.fullCollectionLoadMs} ms → ${after.referenceDbWork.fullCollectionLoadMs} ms`);

if (after.integrity) {
  console.log(`\n## Integrity checks: ${after.integrity.passed}/${after.integrity.total} passed`);
  for (const check of after.integrity.checks) {
    if (!check.pass) console.log(`  FAIL ${check.name} ${JSON.stringify(check.detail)}`);
  }
}
